//
//  StoryReaderModel.swift
//  Pantopus
//
//  One story in the Story Reader: its card (shown at once, from the list it
//  was opened from), then the story read from `GET /api/around-you/stories/
//  :key`. A brief still being written is waited for with `wait=1` (the server
//  holds each read up to 20 s and writes it once for every reader); the
//  sources show and open meanwhile, and a brief that doesn't come shows the
//  sources alone, never a wait that doesn't end. "Locals talking" is the
//  story's post: the post page's own model (`PulsePostDetailViewModel`) does
//  its reactions, replies, saves and reposts with the post endpoints, as the
//  Pulse card does. Reads run in the model, not in a screen, so a fold or a
//  turn that makes the reader's screen anew never cuts one off.
//

import Foundation
import Observation

@Observable
@MainActor
final class StoryReaderModel {
    enum Phase: Equatable {
        case loading
        case loaded
        /// The story is gone (404 STORY_NOT_FOUND).
        case notFound
        case failed(String)
    }

    /// How the brief's writing stands.
    enum BriefWait: Equatable {
        /// Written (or the story has none to wait for).
        case none
        /// Being written: the reader waits on `wait=1`.
        case waiting
        /// Not written after the waits: the sources show alone, with Try again.
        case slow
    }

    /// The key the story was opened with: its id, its post's id or its slug.
    let key: String
    private(set) var phase: Phase
    private(set) var briefWait: BriefWait = .none
    /// The story opened from its card could not be read (offline, a server error): the page says so, with Try again,
    /// instead of a brief that never comes.
    private(set) var couldNotRead = false
    /// The story as the list showed it, until the read comes back.
    private(set) var card: AroundYouStoryCardDTO?
    private(set) var detail: AroundYouStoryDetailDTO?
    /// The story's post (reactions, replies, Save, Repost); nil for a story without one.
    private(set) var talk: PulsePostDetailViewModel?
    var timelineOpen = true
    /// The story's map opened wide, and a link of it in Safari's view: kept here, for the reader is drawn anew when the open
    /// Duo or an iPad turns from beside the page to over it.
    var expandedMap: AroundYouHeroDTO.Map?
    var openedLink: MagazineLink?
    /// The source a citation was tapped for: the reader scrolls to its card and the card flashes.
    private(set) var citedSource: Int?
    private(set) var citeCount = 0
    /// Sources already reported from this reader (their ⋯ says so).
    private(set) var reportedSources: Set<String> = []
    var toast: String?
    /// Mutes the story's topic (the sensitive story's "Mute Crime & safety").
    @ObservationIgnored var onMuteTopic: (@MainActor (String) -> Void)?
    /// Where the reader was scrolled to (the id of the part at its top), kept for a screen made anew by a fold.
    @ObservationIgnored var scrollPlace: String?
    /// The same for the sources and the replies, which can stand in a scroll of their own beside the story, and whether
    /// they were read last: folded to one column, the page goes there.
    @ObservationIgnored var asidePlace: String?
    @ObservationIgnored var readAsideLast = false

    @ObservationIgnored private var loadTask: Task<Void, Never>?
    /// The story as a link's check already read it (`AroundYouStoryProbe`): the first read uses it instead of asking again.
    @ObservationIgnored private var probed: AroundYouStoryDetailDTO?
    @ObservationIgnored private let viewerId: String?
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let store: ScreenStore
    /// How many 20-second waits a brief gets before the reader shows the sources alone.
    private static let briefWaits = 3

    init(key: String, card: AroundYouStoryCardDTO?, viewerId: String?, api: APIClient = .shared) {
        self.key = key
        self.card = card
        self.viewerId = viewerId
        self.api = api
        store = ScreenStore.store(for: api)
        phase = card == nil ? .loading : .loaded
        if let card {
            briefWait = card.briefPending ? .waiting : .none
            makeTalk(for: card)
        } else if let read = AroundYouStoryProbe.read(key) {
            // A story's post link: the check that found the story read it, so it shows at once.
            probed = read
            apply(read)
        }
    }

    /// The story on screen: the read one, keeping the distance the opening card gave its map.
    var story: AroundYouStoryCardDTO? {
        detail?.story ?? card
    }

    /// The map's distance from the viewer's area: the read story has none of its own (AYM contract §3.3).
    var hero: AroundYouHeroDTO? {
        guard let read = detail?.story.hero else { return card?.hero }
        if case let .map(map) = read, map.distanceLabel == nil, case let .map(opened)? = card?.hero {
            return .map(map.with(distanceMiles: opened.distanceMiles, label: opened.distanceLabel))
        }
        return read
    }

    var brief: AroundYouBriefDTO? {
        detail?.brief
    }

    /// The brief can't be shown: written, failed, or too slow. The sources show alone with a note.
    var showsSourcesOnly: Bool {
        guard detail != nil else { return false }
        if brief != nil { return false }
        return story?.briefFailed == true || briefWait == .slow || story?.briefPending == false
    }

    // MARK: - Reading

    /// Reads the story, once per model: a screen made again by a fold or a turn finds it read, or still reading.
    func start() {
        guard loadTask == nil else { return }
        loadTask = Task { [weak self] in
            await self?.read()
        }
    }

    /// Opened again by the person (Back, then the same story): what was read stays on screen, with no spinner, while
    /// the story is read again, and its replies once their copy is over a minute old (the post page's own rule); the
    /// fresh copies take their place. A fold, a turn or a resized window doesn't open the story again: it reads nothing.
    func openedAgain() {
        loadTask?.cancel()
        loadTask = Task { [weak self] in
            await self?.read()
        }
        if let talk {
            Task { await talk.load() }
        }
    }

    /// Pull to refresh: the story (and its replies) read once more, as it is now. A brief still being written is
    /// waited for after, not under the pull's spinner.
    func refresh() async {
        loadTask?.cancel()
        loadTask = nil
        await read(waits: 0)
        if detail?.story.briefPending == true {
            loadTask = Task { [weak self] in
                await self?.read(readsFirst: false)
            }
        }
        await talk?.refresh()
    }

    /// Try again under a brief that didn't come, or a story that couldn't be read.
    func retryBrief() {
        loadTask?.cancel()
        loadTask = Task { [weak self] in
            await self?.read()
        }
    }

    /// The reader was let go (another story opened): a read or a wait still out stops. A half-typed reply waits for the
    /// story to be opened again.
    func stop() {
        loadTask?.cancel()
        loadTask = nil
        if let talk { UnsentReplies.shared.closed(talk) }
    }

    /// Reads the story, then waits (`wait=1`) up to `maxWaits` times for a brief still being written. `readsFirst` false
    /// goes straight to the waits (the story was just read).
    private func read(waits maxWaits: Int = StoryReaderModel.briefWaits, readsFirst: Bool = true) async {
        if detail == nil, card == nil { phase = .loading }
        couldNotRead = false
        do {
            if readsFirst {
                let first = try await firstAnswer()
                guard !Task.isCancelled else { return }
                apply(first)
            }
            var waits = 0
            while detail?.story.briefPending == true, waits < maxWaits {
                briefWait = .waiting
                let next = try await api.request(
                    AroundYouEndpoints.story(key: currentKey, wait: true),
                    as: AroundYouStoryDetailDTO.self
                )
                guard !Task.isCancelled else { return }
                apply(next)
                waits += 1
            }
            if maxWaits > 0 { briefWait = detail?.story.briefPending == true ? .slow : .none }
        } catch is CancellationError {
            return
        } catch APIError.notFound {
            if detail == nil { phase = .notFound }
        } catch let error as APIError {
            if case let .clientError(status, _) = error, status == 404, detail == nil {
                phase = .notFound
                return
            }
            readFailed()
        } catch {
            readFailed()
        }
    }

    /// The story as it is now: the link's check read it a moment ago, else the server is asked.
    private func firstAnswer() async throws -> AroundYouStoryDetailDTO {
        if let probed {
            self.probed = nil
            return probed
        }
        return try await api.request(AroundYouEndpoints.story(key: currentKey), as: AroundYouStoryDetailDTO.self)
    }

    private func readFailed() {
        guard !Task.isCancelled else { return }
        if detail == nil, card == nil {
            phase = .failed("Check your connection and try again.")
        } else if detail == nil {
            // Opened from its card and never read: no brief, no sources yet. Say so, with Try again.
            couldNotRead = true
            briefWait = .none
        } else if briefWait == .waiting {
            // The wait broke off (offline, a timeout): the sources show; Try again waits once more.
            briefWait = .slow
        }
    }

    /// The story's own id once read: the next read asks by it, whatever the reader was opened with.
    private var currentKey: String {
        detail?.story.id ?? card?.id ?? key
    }

    private func apply(_ answer: AroundYouStoryDetailDTO) {
        detail = answer
        phase = .loaded
        if answer.story.briefPending { briefWait = .waiting }
        if talk == nil { makeTalk(for: answer.story) }
    }

    /// The story's post as the post page reads it: shown at once from the card's copy, then read.
    private func makeTalk(for story: AroundYouStoryCardDTO) {
        guard talk == nil, let postId = story.postId ?? story.post?.id else { return }
        if let post = story.post {
            store.seed(post, for: PostsEndpoints.detail(id: post.id))
        }
        let model = UnsentReplies.shared.page(postId: postId, viewerId: viewerId, client: api)
        talk = model
        Task { await model.load() }
    }

    // MARK: - On the page

    /// A `[n]` citation was tapped.
    func cite(_ index: Int) {
        citedSource = index
        citeCount += 1
    }

    /// "Not local", "Low quality" or "Broken link" on a source's ⋯.
    func report(source: AroundYouStorySourceDTO, reason: String) {
        guard !reportedSources.contains(source.id) else { return }
        reportedSources.insert(source.id)
        Task {
            do {
                _ = try await api.request(
                    AroundYouEndpoints.sourceFeedback(sourceId: source.id, reason: reason),
                    as: AroundYouOkDTO.self
                )
                toast = "Thanks. We'll take a look at \(source.outletName)."
            } catch {
                reportedSources.remove(source.id)
                toast = "Couldn't send that. Try again."
            }
        }
    }

    /// The sensitive story's "Mute <topic>".
    func muteTopic() {
        guard let topic = story?.topic else { return }
        onMuteTopic?(topic)
    }

    // MARK: - Screens

    /// The reply box had the keyboard (or was asked for it): the reader's next screen gives it back.
    var wantsKeyboardBack: Bool {
        talk?.returnsToComposer ?? false
    }

    /// A fold, a turn or a resized window made the reader's screen anew: its post reads nothing again for that, and
    /// only a reply box that had the keyboard (or lost it in this move) gets it back.
    func screenMoved() {
        if talk?.returnsToComposer == true { talk?.composerReturnPending() }
        talk?.screens.screensMoved()
    }
}
