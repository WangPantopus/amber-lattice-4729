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
    /// The story as the list showed it, until the read comes back.
    private(set) var card: AroundYouStoryCardDTO?
    private(set) var detail: AroundYouStoryDetailDTO?
    /// The story's post (reactions, replies, Save, Repost); nil for a story without one.
    private(set) var talk: PulsePostDetailViewModel?
    var timelineOpen = true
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

    @ObservationIgnored private var loadTask: Task<Void, Never>?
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

    /// Pull to refresh, or Try again: reads the story (and its replies) again.
    func refresh() async {
        loadTask?.cancel()
        loadTask = nil
        await read(force: true)
        await talk?.refresh()
    }

    /// Try again under a brief that didn't come.
    func retryBrief() {
        loadTask?.cancel()
        loadTask = Task { [weak self] in
            await self?.read(force: true)
        }
    }

    private func read(force _: Bool = false) async {
        if detail == nil, card == nil { phase = .loading }
        do {
            let first = try await api.request(AroundYouEndpoints.story(key: currentKey), as: AroundYouStoryDetailDTO.self)
            guard !Task.isCancelled else { return }
            apply(first)
            var waits = 0
            while detail?.story.briefPending == true, waits < Self.briefWaits {
                briefWait = .waiting
                let next = try await api.request(
                    AroundYouEndpoints.story(key: currentKey, wait: true),
                    as: AroundYouStoryDetailDTO.self
                )
                guard !Task.isCancelled else { return }
                apply(next)
                waits += 1
            }
            briefWait = detail?.story.briefPending == true ? .slow : .none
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

    private func readFailed() {
        guard !Task.isCancelled else { return }
        if detail == nil, card == nil {
            phase = .failed("Check your connection and try again.")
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
        let model = PulsePostDetailViewModel(postId: postId, currentUserId: viewerId, client: api)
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
