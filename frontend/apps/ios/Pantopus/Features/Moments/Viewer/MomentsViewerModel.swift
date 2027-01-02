//
//  MomentsViewerModel.swift
//  Pantopus
//
//  Watching Moments (boards V1–V5): the rings in the order the map gave
//  them, one Moment at a time. A photo shows for about six seconds, a text
//  card a little longer when it's long, a video for its length. Holding,
//  typing a reply, the menus and Seen by pause it. Each Moment is counted
//  once, when it shows; the map turns it grey at once.
//

// swiftlint:disable file_length

import AVFoundation
import Foundation
import Observation
import UIKit

@Observable
@MainActor
final class MomentsViewerModel {
    private(set) var rings: [MomentRingDTO]
    private(set) var ringIndex: Int
    var momentIndex: Int // also set by a step deck's scrub ("Pulse, reinvented", `MomentDeckStrip`)
    private(set) var moment: MomentDTO?
    private(set) var load: Load = .loading
    private(set) var image: UIImage?
    /// A video's first picture, under the player until its first frame.
    private(set) var poster: UIImage?
    /// The quick reaction just chosen, for the pop over the Moment.
    private(set) var reactionPop: ReactionPop?
    /// How far the Moment showing has played, 0 to 1.
    private(set) var progress: Double = 0
    private(set) var myReaction: String?
    private(set) var toast: Toast?
    private(set) var viewers: MomentViewersResponse?
    private(set) var isSaving = false
    /// The viewer is done: the view dismisses.
    private(set) var isClosed = false
    /// "Pulse, reinvented": in the window over the map the run never closes by itself; past its last Moment it rests
    /// there, the bar full, until the reader closes it. Today's screens never set it.
    var restsAtEnd = false
    /// What a chip opened over this viewer (`MomentsViewerSheets`), and the piece playing over the pinboard open there.
    var over: MomentOver? {
        didSet { if over != oldValue { boardPiece = nil } }
    }

    var boardPiece: MomentsWatchSession?
    /// What is typed or picked on the Moment showing and not sent.
    let written = MomentWritten()
    /// It plays a piece of a pinboard: no pinboard chip, the board is where it came from.
    @ObservationIgnored var isPiece = false
    var muted = false {
        didSet { video.isMuted = muted }
    }

    /// Pauses: a finger held down, a reply being typed or the reactions open, a menu or Seen by.
    var holding = false {
        didSet { applyPause() }
    }

    var replying = false {
        didSet { applyPause() }
    }

    var covered = false {
        didSet { applyPause() }
    }

    /// The app left the screen (another app, a call, the notification shade): it picks up where it was.
    var away = false {
        didSet { applyPause() }
    }

    /// A finger is dragging to the person before or after, or a photo is being pinched bigger.
    var handling = false {
        didSet { applyPause() }
    }

    let video = MomentsVideoController()
    let cache = MomentsViewerCache()
    let newOnly: Bool
    @ObservationIgnored private var counted: Set<String> = []
    @ObservationIgnored private var started = false
    @ObservationIgnored private var clock: Task<Void, Never>?
    @ObservationIgnored private var loading: Task<Void, Never>?
    @ObservationIgnored private var skipTask: Task<Void, Never>?
    @ObservationIgnored private var viewersTask: Task<Void, Never>?
    @ObservationIgnored var readingAhead: Task<Void, Never>?
    @ObservationIgnored private var inFlightActions: Set<String> = []
    @ObservationIgnored private var toastAction: (@MainActor () -> Void)?
    @ObservationIgnored private let onWatched: @MainActor (Set<String>) -> Void
    static let photoSeconds = 6.0

    init(request: MomentsWatchRequest, onWatched: @escaping @MainActor (Set<String>) -> Void) {
        rings = request.rings
        newOnly = request.newOnly
        ringIndex = min(max(request.start, 0), max(request.rings.count - 1, 0))
        momentIndex = 0
        self.onWatched = onWatched
        momentIndex = startIndex(in: ringIndex)
        video.onProgress = { [weak self] fraction in self?.progress = fraction }
        video.onEnd = { [weak self] in self?.advance() }
    }

    // MARK: - Playing

    /// The viewer appeared: play the first one. A screen built again by a Duo fold picks up at the same second.
    func start() {
        guard !started else { return applyPause() }
        started = true
        // Listen on the map goes off for the Moment: its loop played on under the Moment's own video or voice.
        ReinventedTownSound.shared.stop()
        show()
    }

    /// Quiet at once; the video lets go and the phone's sound goes back a moment later (`MomentsVideoController.stopAll`).
    func stop() {
        started = false
        clock?.cancel()
        loading?.cancel()
        skipTask?.cancel()
        viewersTask?.cancel()
        readingAhead?.cancel()
        // A voice, a whisper or a voice pin stops with the viewer (I-H7); asked before the video lets go, so the phone's
        // sound is given back once. A pin's card or a pin being dropped closes with it too: either holds every viewer
        // still, and left set the next viewer opened paused.
        MomentSoundPlayer.shared.quietOthers(than: nil)
        MomentTogetherSheets.left(moment?.id, for: nil, by: self)
        video.stopAll()
    }

    func close() {
        stop()
        isClosed = true
    }

    /// Tap right.
    func next() {
        guard let ring else { return close() }
        if let index = nextIndex(in: ring, after: momentIndex) {
            momentIndex = index
            show()
        } else {
            nextRing()
        }
    }

    /// The timer, a video's end, a Moment that could not play: the next one. In the new Pulse's window (`restsAtEnd`) the
    /// run never closes by itself: past its last Moment it rests there, and only the reader moves on. A run of several
    /// people (the town's film is one ring a Moment) plays on from each to the next: resting after each ring's last
    /// Moment, it stopped after the first one.
    private func advance() {
        if restsAtEnd, let ring, nextIndex(in: ring, after: momentIndex) == nil, ringIndex + 1 >= rings.count {
            clock?.cancel()
            // A video that can't play says so, with "Try again": it rested on its first picture with no word.
            if moment?.kind == .video, video.player.currentItem?.status == .failed { load = .failed("Couldn't load this Moment.") }
            return
        }
        next()
    }

    /// Tap left: the one before, else the start of this one.
    func previous() {
        if momentIndex > 0 {
            momentIndex -= 1
        } else if ringIndex > 0 {
            ringIndex -= 1
            momentIndex = 0
        }
        show()
    }

    /// Swipe left: the next ring nearby.
    func nextRing() {
        guard ringIndex + 1 < rings.count else {
            if restsAtEnd { clock?.cancel() } else { close() }
            return
        }
        playRing(at: ringIndex + 1)
    }

    /// Swipe right: the ring before.
    func previousRing() {
        guard ringIndex > 0 else { return }
        playRing(at: ringIndex - 1)
    }

    /// A ring from its first Moment new to you: a swipe, or a face under "Up next" on a table (board T1).
    func playRing(at index: Int) {
        guard rings.indices.contains(index) else { return }
        ringIndex = index
        momentIndex = startIndex(in: index)
        show()
    }

    /// "Pulse, reinvented": the ring showing, with a step deck's other steps put in it in the deck's order, so the
    /// deck's bars can open them (`MomentDeckStrip`). The Moment showing stays as it is. Today's screens never call it.
    func joinRing(_ moments: [MomentBriefDTO], showing index: Int) {
        guard rings.indices.contains(ringIndex), moments.indices.contains(index) else { return }
        rings[ringIndex].moments = moments
        momentIndex = index
    }

    private func show() {
        clock?.cancel()
        loading?.cancel()
        skipTask?.cancel()
        viewersTask?.cancel()
        video.stop()
        progress = 0
        image = nil
        poster = nil
        reactionPop = nil
        MomentSoundPlayer.shared.quietOthers(than: brief?.id)
        // The last Moment's pin card (or the pin being dropped on it) closes, so it no longer holds this one still.
        MomentTogetherSheets.left(moment?.id, for: brief?.id, by: self)
        guard let brief else { return close() }
        // A Moment never plays after its end time, whatever was read earlier.
        if let end = brief.expiresAtDate, end <= Date() {
            cache.forget(brief.id)
            moment = nil
            viewers = nil
            fail(brief.id, .ended)
            return
        }
        moment = cache.cached(brief.id)
        myReaction = moment?.myReaction
        viewers = nil
        load = .loading
        let id = brief.id
        // Read ahead already (the usual case after the first one): it shows in this same frame, with no blank between.
        if let held = cache.ready(id), showNow(held) { return readAhead() }
        loading = Task { [weak self] in await self?.prepare(id) }
    }

    /// Shows a Moment that is in memory without waiting; a video starts once its player is ready (at once, made ready ahead).
    private func showNow(_ detail: MomentDTO) -> Bool {
        switch detail.kind {
        case .text:
            ready(detail.id)
        case .photo:
            guard let picture = cache.heldPicture(detail.id) else { return false }
            image = picture
            ready(detail.id)
        case .video:
            guard let url = detail.media else { return false }
            poster = cache.heldPoster(detail.id)
            play(url, of: detail)
        }
        return true
    }

    /// Reads the Moment (its signed media link), then shows its picture, video or card.
    private func prepare(_ id: String) async {
        do {
            let detail = try await cache.detail(id)
            guard brief?.id == id, !Task.isCancelled else { return }
            moment = detail
            myReaction = detail.myReaction
            try await present(detail)
            readAhead()
        } catch is CancellationError {
            return
        } catch {
            guard brief?.id == id else { return }
            fail(id, error as? MomentsFailure)
        }
    }

    private func present(_ detail: MomentDTO) async throws {
        switch detail.kind {
        case .text:
            ready(detail.id)
        case .photo:
            image = try await cache.picture(for: detail)
            guard brief?.id == detail.id, !Task.isCancelled else { return }
            ready(detail.id)
        case .video:
            guard let url = detail.media else { throw MomentsFailure.notFound }
            // The poster shows at once; the player draws over it from its first frame.
            Task { [weak self] in
                let picture = await self?.cache.poster(for: detail)
                guard let self, brief?.id == detail.id else { return }
                poster = picture
            }
            play(url, of: detail)
        }
    }

    private func play(_ url: URL, of detail: MomentDTO) {
        if !muted, detail.loopSpan == nil { MomentsVoiceAudio.beginVideo() }
        video.isMuted = muted
        video.onReady = { [weak self] in
            guard let self, started, brief?.id == detail.id else { return }
            ready(detail.id)
        }
        video.load(url, id: detail.id, loop: detail.loopSpan)
    }

    private func fail(_ id: String, _ failure: MomentsFailure?) {
        switch failure {
        case .ended:
            load = .gone("This Moment has ended.")
            skipSoon(id)
        case .notFound, .unavailable:
            load = .gone("This Moment isn't available.")
            skipSoon(id)
        case let failure?:
            load = .failed(failure.message)
        case nil:
            load = .failed("Couldn't load this Moment.")
        }
    }

    private func ready(_ id: String) {
        load = .ready
        count(id)
        applyPause()
    }

    private func skipSoon(_ id: String) {
        skipTask?.cancel()
        skipTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1.2))
            guard !Task.isCancelled, let self, started, brief?.id == id else { return }
            advance()
        }
    }

    /// Paused or playing, as the pauses say. Stopped, nothing plays again (a video keeps its last picture after a close).
    private func applyPause() {
        clock?.cancel()
        guard started, load == .ready, let moment else { return }
        if moment.kind == .video {
            if isPaused { video.pause() } else { video.play() }
            guard moment.loopSpan != nil else { return } // A loop (CONTRACT 7j) is timed as a photo.
        }
        guard !isPaused else { return }
        let seconds = duration(of: moment)
        clock = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(50))
                guard let self, !Task.isCancelled else { return }
                progress = min(1, progress + 0.05 / seconds)
                if progress >= 1 {
                    advance()
                    return
                }
            }
        }
    }

    // MARK: - Counting and watching

    private func count(_ id: String) {
        guard !counted.contains(id) else { return }
        counted.insert(id)
        for ringIndex in rings.indices {
            if let index = rings[ringIndex].moments.firstIndex(where: { $0.id == id }) {
                rings[ringIndex].moments[index].seen = true
            }
        }
        // Grey on the map and around their profile picture at once; the server keeps it watched.
        onWatched([id])
        MomentsPeopleRings.shared.watched(id)
        guard !isMine else { return }
        Task { try? await MomentsAPI.send(MomentsEndpoints.view(id: id)) }
    }
}

// MARK: - Toasts, reacting, replying, the … menu and your own

extension MomentsViewerModel {
    func show(_ toast: Toast, action: (@MainActor () -> Void)? = nil) {
        self.toast = toast
        toastAction = action
        let id = toast.id
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(toast.action == nil ? 2.5 : 4))
            if self?.toast?.id == id { self?.toast = nil }
        }
    }

    func runToastAction() {
        toastAction?()
        toastAction = nil
        toast = nil
        // Undo after the last ring was muted: nothing is left to play here; the map shows them again.
        if rings.isEmpty { close() }
    }

    /// Nothing is left to play (the last person was muted or blocked): the
    /// note, with its Undo, stays up for a few seconds before the viewer closes.
    func lingerThenClose() {
        clock?.cancel()
        loading?.cancel()
        video.stop()
        moment = nil
        image = nil
        poster = nil
        load = .gone("")
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            self?.close()
        }
    }

    /// Tries the one showing again after a failure.
    func retry() {
        show()
    }

    /// A quick reaction; the one already chosen takes it back.
    func react(_ emoji: PostReactionEmoji) async {
        guard let moment else { return }
        let actionKey = "react:\(moment.id)"
        guard inFlightActions.insert(actionKey).inserted else { return }
        defer { inFlightActions.remove(actionKey) }
        let targetId = moment.id
        let choice: String? = myReaction.flatMap(PostReactionEmoji.init(wire:)) == emoji ? nil : emoji.rawValue
        let before = myReaction
        myReaction = choice
        if let choice {
            reactionPop = ReactionPop(emoji: choice)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
        do {
            let reply: MomentReactionResponse = try await MomentsAPI.send(MomentsEndpoints.react(id: targetId, emoji: choice))
            if self.moment?.id == targetId { myReaction = reply.myReaction }
        } catch {
            if self.moment?.id == targetId { myReaction = before }
            show(Toast(text: (error as? MomentsFailure)?.message ?? "Couldn't react. Try again."))
        }
    }

    /// Sends the reply to Messages; true when it went.
    func reply(_ text: String) async -> Bool {
        guard let moment else { return false }
        let trimmed = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(1000))
        guard !trimmed.isEmpty else { return false }
        let actionKey = "reply:\(moment.id)"
        guard inFlightActions.insert(actionKey).inserted else { return false }
        defer { inFlightActions.remove(actionKey) }
        do {
            let _: MomentReplyResponse = try await MomentsAPI.send(MomentsEndpoints.reply(id: moment.id, text: trimmed))
            show(Toast(text: "Sent to \(moment.author.shortName) in Messages"))
            return true
        } catch {
            show(Toast(text: (error as? MomentsFailure)?.message ?? "Couldn't send. Try again."))
            return false
        }
    }

    func report(reason: String) async {
        guard let moment else { return }
        let actionKey = "report:\(moment.id)"
        guard inFlightActions.insert(actionKey).inserted else { return }
        defer { inFlightActions.remove(actionKey) }
        do {
            try await MomentsAPI.send(MomentsEndpoints.report(id: moment.id, reason: reason))
            show(Toast(text: "Thanks. The Pantopus team will take a look."))
            // What you reported doesn't keep playing for you: the viewer moves on, and the map leaves it out.
            cache.forget(moment.id)
            removeShowing(moment.id, lingering: true)
        } catch {
            show(Toast(text: (error as? MomentsFailure)?.message ?? "Couldn't send the report. Try again."))
        }
    }

    /// Mutes the author's Moments: their rings leave, with an Undo.
    func muteAuthor(onHide: @escaping @MainActor (String) -> Void, onShow: @escaping @MainActor (String) -> Void) async {
        guard let author = ring?.author else { return }
        let actionKey = "mute:\(author.id)"
        guard inFlightActions.insert(actionKey).inserted else { return }
        defer { inFlightActions.remove(actionKey) }
        do {
            try await MomentsAPI.send(MomentsEndpoints.mute(authorId: author.id))
            onHide(author.id)
            show(Toast(text: "You won't see \(author.shortName)'s Moments.", action: "Undo")) {
                Task {
                    try? await MomentsAPI.send(MomentsEndpoints.unmute(authorId: author.id))
                    onShow(author.id)
                }
            }
            dropAuthor(author.id)
        } catch {
            show(Toast(text: (error as? MomentsFailure)?.message ?? "Couldn't mute. Try again."))
        }
    }

    /// Blocks the author: neither of you sees the other's Moments.
    func blockAuthor(onHide: @escaping @MainActor (String) -> Void) async {
        guard let author = ring?.author else { return }
        let actionKey = "block:\(author.id)"
        guard inFlightActions.insert(actionKey).inserted else { return }
        defer { inFlightActions.remove(actionKey) }
        do {
            try await APIClient.shared.request(BlocksEndpoints.block(userId: author.id))
            onHide(author.id)
            show(Toast(text: "You blocked \(author.shortName)."))
            dropAuthor(author.id)
        } catch {
            show(Toast(text: "Couldn't block \(author.shortName). Try again."))
        }
    }

    /// Their rings leave the queue; the next one plays, or the viewer closes.
    private func dropAuthor(_ id: String) {
        let currentRingId = ring?.id
        let before = rings.prefix(ringIndex).filter { $0.author.id != id }.count
        rings.removeAll { $0.author.id == id }
        MomentsPeopleRings.shared.hide(id)
        guard !rings.isEmpty else { return lingerThenClose() }
        ringIndex = min(before, rings.count - 1)
        if ring?.id != currentRingId {
            momentIndex = startIndex(in: ringIndex)
            show()
        }
    }

    func loadViewers() async {
        guard let moment, isMine else { return }
        let targetId = moment.id
        viewersTask?.cancel()
        let task = Task { [weak self] in
            let loaded: MomentViewersResponse? = try? await MomentsAPI.send(MomentsEndpoints.viewers(id: targetId))
            guard !Task.isCancelled, let self, self.moment?.id == targetId else { return }
            self.viewers = loaded
        }
        viewersTask = task
        await task.value
    }

    /// Deletes the Moment showing; the viewer moves on.
    func delete() async -> Bool {
        guard let moment else { return false }
        let actionKey = "delete:\(moment.id)"
        guard inFlightActions.insert(actionKey).inserted else { return false }
        defer { inFlightActions.remove(actionKey) }
        do {
            try await MomentsAPI.send(MomentsEndpoints.delete(id: moment.id))
        } catch let failure as MomentsFailure where failure != .ended && failure != .notFound {
            show(Toast(text: failure.message))
            return false
        } catch {}
        cache.forget(moment.id)
        show(Toast(text: "Moment deleted"))
        removeShowing(moment.id, lingering: false)
        return true
    }

    /// The Moment showing leaves the queue (deleted, or reported): the next one plays, or the viewer closes,
    /// after a few seconds with its note when `lingering`.
    private func removeShowing(_ id: String, lingering: Bool) {
        guard rings.indices.contains(ringIndex) else { return }
        rings[ringIndex].moments.removeAll { $0.id == id }
        if rings[ringIndex].moments.isEmpty {
            rings.remove(at: ringIndex)
            guard !rings.isEmpty, ringIndex < rings.count else {
                if lingering { lingerThenClose() } else { close() }
                return
            }
            momentIndex = startIndex(in: ringIndex)
        } else {
            momentIndex = min(momentIndex, rings[ringIndex].moments.count - 1)
        }
        show()
    }

    /// Save to Photos: the picture, the video, or the text card drawn as a picture.
    func save(card: UIImage?) async {
        guard let moment, !isSaving else { return }
        isSaving = true
        defer { isSaving = false }
        do {
            try await MomentsSaveToPhotos.save(moment: moment, picture: moment.kind == .text ? card : image, session: cache.session)
            show(Toast(text: "Saved to Photos"))
        } catch {
            show(Toast(text: (error as? MomentsFailure)?.message ?? "Couldn't save to Photos."))
        }
    }
}
