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

    private(set) var load: Load = .loading
    private(set) var placeLabel: String?
    private(set) var chips: [String] = ["all"]
    private(set) var end: String?
    /// Explore pauses here ("Keep exploring?") until the person asks for more.
    private(set) var pause: String?
    private(set) var loadingMore = false
    /// The next page's read failed: its row offers to ask again. It turned for good, and the only "Try again" was the
    /// header's, which reads the first page and drops the pages already here.
    var moreFailed = false
    /// Close circle (`close`), Around me (`around`) or Explore (`explore`).
    private(set) var reach = "around"
    private(set) var miles = 25
    private(set) var chip = "all"
    /// One of the person's circles inside Close circle (CONTRACT 8d); nil is all their connections.
    private(set) var circle: ReinventedCirclePick?
    /// The filters on (CONTRACT 10a), sent instead of the chip, with the map's time row; nil sends today's request.
    private(set) var filters: [String: String]?
    /// PHASE-6 B: the part of the map not under the top line or the sheet, while the sheet rests at peek or half and the
    /// reach is Around me; the list is then what the map shows there (CONTRACT 11a). Nil: the reach's whole list (`goToPart`).
    var box: ReinventedMapBox?
    /// Without a place (CONTRACT 11b): opened from the row at Around me's end, they follow the placed ones for the visit.
    var noPlace = false
    /// Around me's first page (2026-11-29): how many of the reader's people's posts and Moments have no place, for that row.
    private(set) var noPlaceCount = 0
    private(set) var noPlaceCountMore = false
    private(set) var placeUnknown = false // no Home and no location: nothing is "around here"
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
    /// Moments watched in this session so their tile rings flip to seen at once without rebuilding or scrolling the list.
    var seenIds: Set<String> = []
    /// Counts the lists whose rows took the place of another's (an area, the When or Filters, Without a place; PHASE-6 B,
    /// H): on each the list goes where `place.landing` says, never left on an empty stretch past the new end.
    var landings = 0
    /// Where the list stands on the screen, and where it goes with other rows (`ReinventedPulseOpening.swift`).
    @ObservationIgnored let place = ReinventedListPlace()
    /// "Follow a place" is open, and its search. Kept here, not in the row that opens it: a fold or a narrower window
    /// draws the list again, and the search goes on there with what was typed.
    var followsPlace = false
    @ObservationIgnored var followSearch: ReinventedPlaceSearch?
    let cards: ProfilePostCardsModel
    let over = ReinventedPulseOver()

    /// Read by the list as drawn (`rows`, in `ReinventedPulseRows.swift`), as the three values under it are.
    @ObservationIgnored private(set) var items: [ReinventedListItemDTO] = []
    /// Explore: why each item is there, and how many of the first are "Today, elsewhere".
    @ObservationIgnored private(set) var why: [String: String] = [:]
    @ObservationIgnored private(set) var pickedCount = 0
    @ObservationIgnored private(set) var bands: [ReinventedBandDTO] = []
    /// Observed: the "loading more" row asks for the next page by it (`nextPage`), once per page. Ignored, the row kept
    /// the page it was first drawn with, and the list stopped after its second page (the iPad's list window, 11-28).
    private var cursor: String?
    @ObservationIgnored var reading: Task<Void, Never>?
    @ObservationIgnored var following: Task<Void, Never>?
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
        cards.takeOut = Self.takeOut
    }

    // MARK: - Reading

    /// `forgettingKept`: someone was muted or blocked, or a post was changed or deleted. The areas kept for this visit are
    /// not shown again as they were read: a kept area listed that person's things until its own read came back.
    func refresh(forgettingKept: Bool = false) async {
        if forgettingKept {
            kept = [:]
            keptOrder = []
        }
        // Open on what the map shows, or on its way from there: everything within reach is asked first, and may be the list now.
        if place.opening || place.part != nil && box != nil { return await openAgain(toTop: place.opening && forgettingKept) }
        place.unread = false
        reading?.cancel()
        let task = Task { await read(cursor: nil) }
        reading = task
        await task.value
    }

    func loadMore() async {
        // Not while other rows are on their way: this page would be the last list's.
        guard let cursor, !loadingMore, !counting, place.arriving < 1, load == .loaded else { return }
        loadingMore = true
        moreFailed = false
        // The next page is read in a task of its own, not the asking row's: the "loading more" row comes and goes as the
        // list scrolls and is laid out again, and a read cancelled with the row's task was asked again and again without
        // ever landing (the iPad's list window, 11-28). `loadingMore` keeps it to one read per page; a page of an area
        // the list has left meanwhile is dropped.
        let area = keepKey
        await Task { await read(cursor: cursor, area: area) }.value
        loadingMore = false
    }

    /// The map came to rest (or the sheet moved to another rest): the list follows the new area 250 ms later, dropping a
    /// read in flight; the old rows stay, dimmed, until the new ones come. An area seen this visit shows at once. The
    /// sheet open (nil): the map's rows stay as they are until everything within reach takes their place (`openWhole`), or
    /// for good, when that holds nothing of the person's own area and `part`, the part of the map under the list, does.
    func follow(_ next: ReinventedMapBox?, or part: ReinventedMapBox? = nil, toTop: Bool = false) {
        // An area worked out while the screen had no size yet (a division by nothing) is no area: followed, the read was
        // refused as an invalid map area (I-M2).
        if let area = next ?? part, ![area.south, area.west, area.north, area.east].allSatisfy(\.isFinite) { return }
        let next = reach == "around" ? next : nil
        place.part = next == nil ? part : nil
        if next != nil { (place.wholeShown, place.tried) = (false, nil) }
        // Everything within reach is already on its way.
        if next == nil, place.opening {
            if toTop { place.startsAtTop = true }
            return
        }
        // A read pending for another area is dropped either way (panned away and back: the list stays), and so is
        // everything within reach when the sheet is lowered again before it has come.
        following?.cancel()
        (place.opening, place.heading) = (false, false)
        // The same area but for a nudge (the map nudged by a location update, the sheet back at the same rest): the list
        // stays as it is, with the pages it has already loaded. Compared as text rounded to four places, a move of a
        // metre could cross a rounding line, and a map following the phone sent the list back to its top again and again.
        if let next, let box, next.isAbout(box), !place.unread {
            // The same area brings no new page to look for a pin's row in (a read still out may).
            if !counting { seek() }
            return
        }
        guard next != nil || box != nil else { return wholeIsDrawn(toTop: toTop) }
        place.seeking?.cancel()
        place.heading = next != nil && part != nil
        if toTop { place.startsAtTop = true } // here too: a swipe right after the landing takes this read's place
        following = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            await self?.turn(to: next, toTop: toTop)
        }
    }

    private func turn(to next: ReinventedMapBox?, toTop: Bool) async {
        // The first area: the whole reach's first page, still out with nothing shown, names the town for the pill (an
        // area's answer names none). It is given up to a second to land before the area's read takes its place.
        var waits = 0
        while box == nil, items.isEmpty, load == .loading, counting, waits < 10, !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(100))
            waits += 1
        }
        guard !Task.isCancelled else { return }
        // Nor does a row of Explore's shelf stay when nothing else is drawn: the new rows would come above it, out of sight.
        if toTop || isLocallyEmpty { place.startsAtTop = true }
        if next == nil, load == .loaded, !items.isEmpty {
            // What the map showed is read no more; it only stays drawn.
            place.unread = place.unread || counting || couldNotRefresh || place.arriving > 0 || place.shown?.box != box
            reading?.cancel()
            endRead(failed: false)
            if place.unread { _ = startRead(firstPage: true) }
            place.opening = true
            return await openWhole()
        }
        (box, place.heading) = (next, false)
        if next != nil { place.wholeShown = false }
        if let hit = kept[keepKey] {
            // An area seen before: its kept rows at once, refreshed quietly behind them (no dimming). They are older than
            // what was done on the cards since, which stays over them.
            reading?.cancel()
            await arrive(hit, revision: -1)
            guard !Task.isCancelled else { return }
        } else {
            stale = !items.isEmpty
        }
        await refresh()
    }

    /// Which page the list reads next: a new one asks again (the "loading more" row's read runs once per page).
    var nextPage: String? {
        cursor
    }

    /// What one first page is kept under.
    var keepKey: String {
        "\(listKey)|\(miles)|\(Self.area(box))"
    }

    /// Which list it is, whatever part of the map it is read for: how far Around me goes changes nothing in one of those.
    var listKey: String {
        let filtered = (filters ?? [:]).sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: "&")
        // Whose list it is comes first: the reach, how far, and the circle. Without them a Close circle's first page
        // was kept under the same key as Around me's and another circle's (wherever no part of the map is picked), so
        // one's private posts were shown under another's name, and a "load more" begun for one was added to another.
        return "\(reach)|\(box == nil ? miles : 0)|\(circle?.id ?? "")|\(chip)|\(filtered)|\(noPlace)"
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

    func pick(reach: String, miles: Int, circle: ReinventedCirclePick? = nil, first: ReinventedOwnFirst? = nil) async {
        guard reach != self.reach || miles != self.miles || circle != self.circle else { return }
        // "Follow a place" doesn't outlive Explore's list.
        (place.first, followsPlace) = (first, false)
        // What the map shows is the same however far Around me goes: its rows stay.
        let stays = reach == self.reach && box != nil
        if reach != self.reach { place.wholeShown = false }
        self.reach = reach
        self.miles = miles
        self.circle = reach == "close" ? circle : nil
        chip = "all"
        if stays { return await refresh() }
        // The map's area goes with Around me only (CONTRACT 11a); the view sets it again at the next rest.
        if reach != "around" { box = nil }
        // What the pill now names, never the last reach's rows under it: loading until it comes, or why it didn't.
        items = []
        cursor = nil
        load = .loading
        place.seeksNothing()
        // A read still out was the last reach's, and Explore's reads end no watch: left counting, its two seconds said
        // "Couldn't refresh" over an Explore that had come, or its dimming stayed on the new rows.
        readNumber += 1
        endRead(failed: false)
        moreFailed = false
        await refresh()
    }

    private func read(cursor: String?, area: String? = nil) async {
        // Only what is not loaded yet shows the skeleton: a loaded list with nothing in it kept its words, strip and
        // buttons through a re-read (each map rest in a quiet area swapped them for grey tiles and back).
        if cursor == nil, items.isEmpty, load != .loaded { load = .loading }
        // A tap made while this read is out keeps its value over what the read brings.
        let revision = cards.actionRevision
        if reach == "explore" { return await readExplore(cursor: cursor, revision: revision, area: area) }
        let number = startRead(firstPage: cursor == nil)
        // A list's later pages are measured from where its first one was, wherever the phone is by then.
        let point = cursor == nil ? DeviceLocationProvider.shared.lastKnown() : place.point
        guard let data = await fetch(endpoint(box: box, cursor: cursor, from: point)) else {
            // Cancelled: a newer read is out and owns the state. Failed: the last rows stay with "Try again"; a next page
            // says so in its own row (`moreFailed`), unless the list has moved on to another area meanwhile.
            if cursor != nil {
                nextPageFailed(of: area)
            } else if !Task.isCancelled, number == readNumber {
                endRead(failed: !items.isEmpty)
            }
            return
        }
        // Read off the main thread, then the late-answer checks, as after the request.
        let decoded = await Self.page(from: data)
        guard !Task.isCancelled, number == readNumber || cursor != nil else { return } // a late answer is thrown away
        if let area, area != keepKey { return }
        guard let page = decoded else {
            if cursor != nil { moreFailed = true } else { endRead(failed: !items.isEmpty) }
            if items.isEmpty { load = .failed("Couldn't load Pulse. Try again.") }
            return
        }
        guard cursor == nil else {
            endRead(failed: false)
            return show(page, appending: true, revision: revision)
        }
        await begin(with: page, from: point, revision: revision, number: number)
    }

    private func endpoint(box: ReinventedMapBox?, cursor: String?, from point: CLLocationCoordinate2D?) -> Endpoint {
        ReinventedEndpoints.list(
            reach: reach,
            miles: reach == "around" ? miles : nil,
            chip: chip,
            at: point.map { ($0.latitude, $0.longitude) },
            cursor: cursor,
            circle: reach == "close" ? circle?.id : nil,
            filters: filters,
            box: box,
            noPlace: noPlace,
            first: place.first.flatMap { $0.reach == reach ? $0.id : nil }
        )
    }

    /// One page of the list for a part of the map, or of everything within reach: nothing on the screen changes with it.
    /// Nil: it didn't come.
    func pageAside(of box: ReinventedMapBox?, after cursor: String?, from point: CLLocationCoordinate2D?) async -> ReinventedListResponse? {
        guard let data = await fetch(endpoint(box: box, cursor: cursor, from: point)),
              let page = await Self.page(from: data) else { return nil }
        return Task.isCancelled ? nil : page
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
        case 400 where Self.code(response.data) == "INVALID_CURSOR":
            place.pageRefused = true
        case 403:
            await PulseReinventedFlags.shared.recheck()
            // A refusal that isn't the switch (it is still on): said, not left as a list that loads for ever (I-M1).
            if PulseReinventedFlags.shared.isOn, items.isEmpty { load = .failed("Couldn't load Pulse. Try again.") }
        default:
            if items.isEmpty { load = .failed("Couldn't load Pulse. Try again.") }
        }
        return nil
    }

    /// Explore (CONTRACT 6f): the picked ten on the first page, then newest with variety, pausing at "Keep exploring?".
    private func readExplore(cursor: String?, revision: Int, area: String?) async {
        let here = DeviceLocationProvider.shared.lastKnown()
        let endpoint = ReinventedEndpoints.explore(at: here.map { ($0.latitude, $0.longitude) }, cursor: cursor)
        guard let data = await fetch(endpoint) else { return }
        if let area, area != keepKey { return } // "Keep exploring?" answered after another reach was picked: dropped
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
        showPosts(revision: appending ? -1 : revision)
        load = .loaded
    }

    func show(_ page: ReinventedListResponse, appending: Bool, revision: Int) {
        if appending {
            // A row already in the list is not added again (a post that moved up between two pages comes back on the
            // next one): two rows with one id make the list draw wrongly.
            let have = Set(items.map(\.id))
            items += page.items.filter { !have.contains($0.id) }
        } else {
            items = page.items
        }
        stale = false
        moreFailed = false
        if !appending {
            bands = page.bands
            // An answer for the map's box says nothing of the reader's own place, as with its name below.
            if box == nil || page.needsPlace { placeUnknown = page.needsPlace }
            if let chips = page.chips { self.chips = chips.isEmpty ? ["all"] : chips }
            if box == nil, reach == "around", page.holdsOwnArea { place.wholeShown = true }
            name(page)
            count = box == nil ? nil : page.count
            countMore = box != nil && page.countMore
            noPlaceCount = reach == "around" ? page.noPlaceCount ?? 0 : 0
            noPlaceCountMore = page.noPlaceCountMore
        }
        cursor = page.nextCursor
        end = page.end
        pause = nil
        // The rows above a next page were read before it: a reaction or "1 answer" given on one of them stays.
        showPosts(revision: appending ? -1 : revision)
        load = page.needsPlace && items.isEmpty ? .needsPlace : .loaded
    }
}

// MARK: - The list that follows the map (PHASE-6 H)

extension ReinventedPulseModel {
    /// A list's first page is here: the list, unless it is open and what the map shows takes its place (`partInstead`).
    private func begin(with page: ReinventedListResponse, from point: CLLocationCoordinate2D?, revision: Int, number: Int) async {
        name(page)
        let part = await partInstead(of: page, from: point, revision: revision)
        guard part != .shown, !Task.isCancelled, number == readNumber else { return }
        endRead(failed: part == .unread)
        keep(page)
        place.point = point
        await arrive(page, revision: revision)
    }

    /// With the map's box the answer names no place: the pill keeps the town's name.
    private func name(_ page: ReinventedListResponse) {
        if box == nil || page.placeLabel != nil { placeLabel = page.placeLabel }
    }

    private func showPosts(revision: Int) {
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
