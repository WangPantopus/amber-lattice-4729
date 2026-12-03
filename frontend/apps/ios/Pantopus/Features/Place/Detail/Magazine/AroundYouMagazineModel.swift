//
//  AroundYouMagazineModel.swift
//  Pantopus
//
//  What the Around you magazine shows and keeps (founder, 2026-12-02): the
//  first page's magazine for the place Today shows, the topic chip that is
//  open and its stories a page at a time (under All, the Earlier stories
//  behind the first page), the topics the person muted, and the story open
//  in the Story Reader. The open story's reader model lives here, above the
//  screens, because on the iPhone Duo and the iPad a fold, a turn or a
//  resized window moves the reader between the page beside the magazine and
//  Today's stack, and its brief, its place, its reply and its keyboard stay.
//  `TodayAroundYouModel` reads the first page and hands its magazine here.
//  Parity twin of Android's `AroundYouMagazineViewModel`.
//

import Foundation
import Observation

@Observable
@MainActor
final class AroundYouMagazineModel {
    /// The first page's magazine; nil before the first read and from a server before the magazine.
    private(set) var magazine: AroundYouMagazineDTO?
    /// The topics muted for this account: the server's, or the person's choice while it is on its way.
    private(set) var mutedTopics: Set<String> = []
    /// Which chip is open: "all" (the magazine, then Earlier) or a topic's own list.
    private(set) var list = AroundYouListDTO.all
    /// The open list's stories read so far, each once, in the server's order.
    private(set) var listStories: [AroundYouStoryCardDTO] = []
    private(set) var listState: AroundYouListState = .idle
    /// Counts the list's reads: the list's foot is made anew after each, so reaching it again asks for the next.
    private(set) var listFoot = 0
    /// More than one page of the open list was read: its end says so.
    private(set) var listRanLong = false
    /// Action feedback ("Muted Crime & safety."), at the page's foot.
    var toast: String?
    /// The Topics sheet is open.
    var showsTopics = false
    /// The story open in the reader.
    private(set) var openedStoryId: String?
    /// The open reader is on the page beside the magazine (else it is pushed on Today's stack).
    private(set) var readerShowsBeside = false
    /// Counts the times the open reader's screen was made anew to give its reply box the keyboard back.
    private(set) var readerScreen = 0
    /// Upcoming events this account added to the calendar on this device (so "+ Cal" reads "Added" after a relaunch).
    private(set) var addedToCalendar: Set<String> = []
    /// Who is reading: another account gets its own reader models.
    private(set) var viewerId: String?
    /// The topics' names and whether each can be muted (the server's preferences answer, else the magazine's chips).
    private(set) var preferenceTopics: [AroundYouTopicDTO] = []
    /// How the Topics sheet's read of the preferences stands.
    private(set) var preferencesState: PreferencesState = .idle

    enum PreferencesState: Equatable {
        case idle, loading, loaded, failed
    }

    @ObservationIgnored private var place: AroundYouPlace?
    @ObservationIgnored private var listNext: String?
    @ObservationIgnored private var listPages = 0
    /// Bumped when the open list starts over (another chip, another place): a read still out is for the old one.
    @ObservationIgnored private var listRun = 0
    /// The mutes the person chose that the server has not answered yet.
    @ObservationIgnored private var muteRevision = 0
    @ObservationIgnored private var readers: [String: StoryReaderModel] = [:]
    /// The server's preferences were read: its topics stand, whatever chips an edition offers.
    @ObservationIgnored private var preferencesRead = false
    /// The events added to the calendar, oldest first (the newest few hundred are kept).
    @ObservationIgnored private var addedOrder: [String] = []
    /// The stories the reader steps through with Prev and Next: the list it was opened from.
    @ObservationIgnored private(set) var readingOrder: [String] = []
    /// Every story seen on the page or a list, by id: a story opens at once from its card while its brief is read.
    @ObservationIgnored private var cardsById: [String: AroundYouStoryCardDTO] = [:]
    /// Reads the first page again (a mute changed what it holds).
    @ObservationIgnored var reloadPage: (@MainActor () async -> Void)?
    private let api: APIClient

    /// The topics the server lets a person mute today, for a story read before the preferences are (AYM contract §3.3).
    private static let mutableFallback: Set<String> = ["politics", "crime", "sports"]

    init(api: APIClient = .shared) {
        self.api = api
    }

    // MARK: - The page

    /// A read of the first page came back for `place`. Another place starts its lists over and closes the story.
    func show(_ magazine: AroundYouMagazineDTO?, place: AroundYouPlace?, viewerId viewer: String?) {
        if viewer != viewerId {
            viewerId = viewer
            readers.values.forEach { $0.stop() }
            readers = [:]
            closeStory()
            loadAddedToCalendar()
            // Another account's topics are its own.
            preferencesRead = false
            preferenceTopics = []
            preferencesState = .idle
        }
        if place != self.place {
            self.place = place
            closeStory()
            startList(AroundYouListDTO.all)
        }
        self.magazine = magazine
        guard let magazine else { return }
        remember(magazine.cards)
        // The server's mutes, unless the person changed them and the server has not answered yet.
        if muteRevision == 0 { mutedTopics = Set(magazine.mutedTopics) }
        // The edition's chips stand in for the topics until the server's preferences are read; after that they only
        // lend their names (a chip list holds only the topics the place has stories for, the sheet holds them all).
        if preferencesRead {
            preferenceTopics = mergedTopics(preferenceTopics)
        } else if preferenceTopics.isEmpty || magazine.topics.contains(where: \.mutable) {
            preferenceTopics = mergedTopics(magazine.topics)
        }
        // A chip the place no longer offers (a quieter week, or a muted topic) falls back to All.
        if list != AroundYouListDTO.all, !chips.contains(where: { $0.id == list }) {
            startList(AroundYouListDTO.all)
        }
    }

    /// The place went (no place, signed out): nothing shows.
    func clear() {
        magazine = nil
        place = nil
        closeStory()
        startList(AroundYouListDTO.all)
    }

    /// The chips over the magazine: the server's topics without the muted ones.
    var chips: [AroundYouTopicDTO] {
        (magazine?.topics ?? []).filter { !$0.muted && !mutedTopics.contains($0.id) }
    }

    /// How many topics are muted ("2 muted" on the Topics button).
    var mutedCount: Int {
        mutedTopics.count
    }

    /// A story shows unless one of its topics is muted, as the server decides (it leaves those out; this hides them at
    /// once).
    func shows(_ story: AroundYouStoryCardDTO) -> Bool {
        mutedTopics.isEmpty || (mutedTopics.isDisjoint(with: story.topics) && !mutedTopics.contains(story.topic))
    }

    var lead: AroundYouStoryCardDTO? {
        magazine?.lead.flatMap { shows($0) ? $0 : nil }
    }

    var stories: [AroundYouStoryCardDTO] {
        (magazine?.stories ?? []).filter(shows)
    }

    var acrossState: [AroundYouStoryCardDTO] {
        (magazine?.acrossState ?? []).filter(shows)
    }

    /// The open list's stories as they show: under All, Earlier without the ones on the first page.
    var shownListStories: [AroundYouStoryCardDTO] {
        let shown = listStories.filter(shows)
        guard list == AroundYouListDTO.all, let magazine else { return shown }
        let onPage = Set(magazine.cards.map(\.id))
        return shown.filter { !onPage.contains($0.id) }
    }

    /// Nothing at all to read on the open chip.
    var isEmpty: Bool {
        if list == AroundYouListDTO.all {
            return lead == nil && stories.isEmpty && acrossState.isEmpty && shownListStories.isEmpty
                && (listState == .ended || magazine?.next == nil)
        }
        return shownListStories.isEmpty && listState == .ended
    }

    // MARK: - Lists

    /// A chip was picked: its list starts from the top (All's Earlier waits until its end nears).
    func select(list id: String) {
        guard id != list else { return }
        startList(id)
        if id != AroundYouListDTO.all { Task { await readNextPage() } }
    }

    /// The list's foot came near the screen: the next page is read.
    func listEndNeared() {
        guard listState == .idle || listState == .more else { return }
        Task { await readNextPage() }
    }

    /// "Try again" under a list that could not be read.
    func retryList() {
        guard listState == .failed else { return }
        Task { await readNextPage() }
    }

    private func startList(_ id: String) {
        list = id
        listStories = []
        listNext = nil
        listPages = 0
        listRanLong = false
        listState = .idle
        listRun += 1
        listFoot += 1
    }

    /// Where the open list's next page starts: Earlier continues from the magazine's own `next`.
    private var nextCursor: String?? {
        if listPages > 0 { return .some(listNext) }
        if list == AroundYouListDTO.all {
            // No `next` on the magazine: there is nothing earlier.
            guard let start = magazine?.next else { return nil }
            return .some(start)
        }
        return .some(nil)
    }

    private func readNextPage() async {
        guard let place, listState != .loading, listState != .ended else { return }
        guard let cursor = nextCursor else {
            listState = .ended
            listFoot += 1
            return
        }
        let run = listRun
        let asked = list
        listState = .loading
        do {
            let answer = try await api.request(place.list(asked, before: cursor), as: AroundYouListPageDTO.self)
            guard run == listRun else { return }
            var seen = Set(listStories.map(\.id))
            listStories += answer.stories.filter { seen.insert($0.id).inserted }
            remember(answer.stories)
            listNext = answer.next
            listPages += 1
            listRanLong = listPages > 1
            listState = answer.next == nil ? .ended : .more
            listFoot += 1
        } catch {
            guard run == listRun else { return }
            listState = .failed
        }
    }

    /// Reads the open list's pages again, as many as were read, and swaps them in whole (a pull to refresh, or back
    /// from the reader): each story keeps its place with its counts as they are now. A failed read keeps what shows.
    func rereadList() async {
        guard let place, listPages > 0, listState != .loading else { return }
        let run = listRun
        let asked = list
        let pages = listPages
        var stories: [AroundYouStoryCardDTO] = []
        var seen = Set<String>()
        var next: String? = asked == AroundYouListDTO.all ? magazine?.next : nil
        if asked == AroundYouListDTO.all, next == nil { return }
        for index in 0..<pages {
            guard let answer = try? await api.request(place.list(asked, before: next), as: AroundYouListPageDTO.self),
                  run == listRun, pages == listPages else { return }
            stories += answer.stories.filter { seen.insert($0.id).inserted }
            next = answer.next
            if next == nil, index < pages - 1 { break }
        }
        guard run == listRun, pages == listPages, listState != .loading else { return }
        listStories = stories
        remember(stories)
        listNext = next
        listState = next == nil ? .ended : .more
        listFoot += 1
    }

    // MARK: - The open story

    /// The open story was opened by the magazine itself (the lead, beside the magazine), not by the person: a window
    /// too narrow for two pages closes it instead of pushing it.
    private(set) var openedByMagazine = false

    /// Opens the lead story beside the magazine, as the newspaper split shows it before anything is picked.
    func openLead(_ storyId: String, in order: [String]) {
        open(storyId: storyId, in: order, byPerson: false)
        openedByMagazine = true
    }

    /// The person read on in the story the magazine opened (scrolled it): it is theirs now, kept through a fold.
    func readerEngaged() {
        openedByMagazine = false
    }

    /// Opens a story from a card. `order` is the list it was opened from (Prev and Next step through it). The person
    /// opening a story whose reader was kept (Back, then the same story) has it read again; the lead the magazine opens
    /// beside itself (`byPerson` false), again after a fold or a turn, reads nothing again.
    func open(storyId: String, in order: [String], byPerson: Bool = true) {
        openedByMagazine = false
        readingOrder = order.isEmpty ? [storyId] : order
        guard openedStoryId != storyId else { return }
        openedStoryId = storyId
        // Only the open story's reader is kept; the others stop reading (a brief's wait included).
        for (id, reader) in readers where id != storyId {
            reader.stop()
        }
        readers = readers.filter { $0.key == storyId }
        if byPerson { readers[storyId]?.openedAgain() }
    }

    /// A story asked for by a link (`TodayStoryLinks`): the magazine's screen opens it where the room is.
    private(set) var linkedStory: TodayStoryLinkRequest?

    func openFromLink(_ request: TodayStoryLinkRequest) {
        linkedStory = request
    }

    /// The magazine's screen took the linked story.
    func linkTaken(_ request: TodayStoryLinkRequest) {
        if linkedStory == request { linkedStory = nil }
    }

    /// The open story closed (Back, or its place or account went).
    func closeStory() {
        openedStoryId = nil
        readerShowsBeside = false
        openedByMagazine = false
    }

    /// The reader beside the magazine shows: where to tap before a story is picked, or the story once it is there.
    var showsReaderColumn: Bool {
        openedStoryId == nil || readerShowsBeside
    }

    /// The open reader is on the page beside the magazine now, or left it for the stack.
    func readerMoved(beside: Bool) {
        readerShowsBeside = beside && openedStoryId != nil
    }

    /// The open story's reader model, the same one however often its screen is made.
    func reader(for storyId: String) -> StoryReaderModel {
        if let reader = readers[storyId] { return reader }
        let reader = StoryReaderModel(key: storyId, card: cardsById[storyId], viewerId: viewerId, api: api)
        reader.onMuteTopic = { [weak self] topic in self?.setMuted(topic, muted: true) }
        readers[storyId] = reader
        return reader
    }

    /// A fold or a turn moved the open reader between the stack and the page beside the magazine.
    func readerScreenMoved() {
        guard let openedStoryId else { return }
        readers[openedStoryId]?.screenMoved()
    }

    /// The reader's reply box lost the keyboard in a fold: its screen is made once more, which gives it back.
    func giveKeyboardAgainIfLost() {
        guard let openedStoryId, let reader = readers[openedStoryId], reader.wantsKeyboardBack else { return }
        reader.screenMoved()
        readerScreen += 1
    }

    /// The story before and after the open one in the list it was opened from (nil at the ends): a reader opened from
    /// a link uses the server's own.
    func neighbours(of storyId: String) -> (previous: StoryLink?, next: StoryLink?) {
        guard let index = readingOrder.firstIndex(of: storyId) else { return (nil, nil) }
        let previous = index > 0 ? link(readingOrder[index - 1]) : nil
        let next = index + 1 < readingOrder.count ? link(readingOrder[index + 1]) : nil
        return (previous, next)
    }

    private func link(_ id: String) -> StoryLink? {
        guard let card = cardsById[id] else { return nil }
        return StoryLink(id: id, headline: card.headline)
    }

    /// The order of the stories as the open chip shows them: the magazine's, then Earlier; or the chip's list.
    var shownOrder: [String] {
        if list == AroundYouListDTO.all {
            return ((lead.map { [$0] } ?? []) + stories + acrossState + shownListStories).map(\.id)
        }
        return shownListStories.map(\.id)
    }

    /// A story seen on the page, by id.
    func card(_ id: String) -> AroundYouStoryCardDTO? {
        cardsById[id]
    }

    private func remember(_ cards: [AroundYouStoryCardDTO]) {
        for card in cards {
            cardsById[card.id] = card
        }
    }
}

// MARK: - Topics and the calendar

extension AroundYouMagazineModel {
    // MARK: - Topics

    /// The topics a person can mute, in the server's order.
    var mutableTopics: [AroundYouTopicDTO] {
        preferenceTopics.filter(\.mutable)
    }

    /// Whether a story's topic can be muted ("Mute Crime & safety" on a sensitive story): the server's word once read.
    func canMute(_ topic: String) -> Bool {
        if mutableTopics.contains(where: { $0.id == topic }) { return true }
        return !preferencesRead && Self.mutableFallback.contains(topic)
    }

    /// Reads which topics can be muted and which are (the Topics sheet opening).
    func loadPreferences() async {
        preferencesState = .loading
        do {
            let answer = try await api.request(AroundYouEndpoints.preferences(), as: AroundYouPreferencesDTO.self)
            if !answer.topics.isEmpty {
                preferenceTopics = mergedTopics(answer.topics)
                preferencesRead = true
            }
            if muteRevision == 0 { mutedTopics = Set(answer.mutedTopics) }
            preferencesState = .loaded
        } catch {
            preferencesState = .failed
        }
    }

    /// Mutes or unmutes a topic: it leaves (or comes back to) the magazine, its chip and the Briefings at once, and the
    /// server is told; a refusal puts it back.
    func setMuted(_ topic: String, muted: Bool) {
        let before = mutedTopics
        var after = before
        if muted { after.insert(topic) } else { after.remove(topic) }
        guard after != before else { return }
        mutedTopics = after
        muteRevision += 1
        let revision = muteRevision
        if muted, list == topic { startList(AroundYouListDTO.all) }
        Task {
            do {
                let answer = try await api.request(
                    AroundYouEndpoints.updatePreferences(mutedTopics: after.sorted()),
                    as: AroundYouPreferencesDTO.self
                )
                guard revision == muteRevision else { return }
                mutedTopics = Set(answer.mutedTopics)
                if !answer.topics.isEmpty {
                    preferenceTopics = mergedTopics(answer.topics)
                    preferencesRead = true
                }
                muteRevision = 0
                await reloadPage?()
            } catch {
                guard revision == muteRevision else { return }
                mutedTopics = before
                muteRevision = 0
                toast = "Couldn't update your topics. Try again."
            }
        }
    }

    /// The name of a topic ("Crime & safety").
    func topicLabel(_ id: String) -> String {
        preferenceTopics.first { $0.id == id }?.label
            ?? magazine?.topics.first { $0.id == id }?.label
            ?? id.capitalized
    }

    /// The preferences' topics, with the names the magazine gives them where the preferences have none.
    private func mergedTopics(_ topics: [AroundYouTopicDTO]) -> [AroundYouTopicDTO] {
        let names = Dictionary((magazine?.topics ?? []).map { ($0.id, $0.label) }) { first, _ in first }
        return topics.map { topic in
            AroundYouTopicDTO(id: topic.id, label: names[topic.id] ?? topic.label, mutable: topic.mutable, muted: topic.muted)
        }
    }

    // MARK: - Calendar

    func markAddedToCalendar(_ id: String) {
        addedOrder.removeAll { $0 == id }
        addedOrder.append(id)
        // The newest few hundred are enough: an event long past has no button any more.
        if addedOrder.count > 300 { addedOrder.removeFirst(addedOrder.count - 300) }
        addedToCalendar = Set(addedOrder)
        UserDefaults.standard.set(addedOrder, forKey: Self.calendarKey(viewerId))
    }

    /// Each account keeps its own: another person signed in on the device sees "+ Cal" on the events they didn't add.
    private static func calendarKey(_ viewer: String?) -> String {
        "aroundYou.magazine.addedToCalendar.\(viewer ?? "signedOut")"
    }

    private func loadAddedToCalendar() {
        addedOrder = UserDefaults.standard.stringArray(forKey: Self.calendarKey(viewerId)) ?? []
        addedToCalendar = Set(addedOrder)
    }
}

/// A story the reader can step to.
struct StoryLink: Hashable {
    let id: String
    let headline: String
}
