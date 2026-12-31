//
//  MomentsUploader.swift
//  Pantopus
//
//  Posting a Moment keeps going after the Post sheet closes (board P5): the
//  Moment is made while the sheet is up, then its file uploads in the background
//  (`MomentsBackgroundUpload`) with retries and Lock Screen progress. Each waits
//  in its own outbox folder so interrupted uploads resume at the next launch.
//

import CoreLocation
import Foundation
import Logging
import Observation
import UIKit

/// What a waiting upload needs after a relaunch.
private struct MomentOutboxManifest: Codable {
    let id: String
    let account: String
    let momentId: String
    let latitude: Double
    let longitude: Double
    let media: MomentPreparedMedia
    var hours: Int?
    var noLocation: Bool?
    var series: String?
    var part: Int?
    var quiet: Bool?
    var later: Bool?
}

@Observable
@MainActor
final class MomentsUploader {
    static let shared = MomentsUploader()

    private(set) var postings: [MomentPosting] = []
    /// Bumped each time a Moment goes live or ends up held: the map reads its rings again.
    private(set) var finished = 0
    /// A sentence for the map after a Moment couldn't post or waits for review; the map clears it once shown.
    var notice: String?
    var liveNote: String?
    /// A plain sentence for the same pill, without its check mark ("This Moment has ended." after a link to one).
    var plainNote: String?
    /// Where the Moment that just went live is pinned, and its id for spotlighting above clusters.
    var liveSpot: CLLocationCoordinate2D?
    var liveMomentId: String?

    @ObservationIgnored private var tasks: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var media: [String: MomentPreparedMedia] = [:]
    @ObservationIgnored private var resumed = false
    /// Postings picked up from the outbox at launch: the system may still be carrying their upload.
    @ObservationIgnored private var pickedUp: Set<String> = []
    private let logger = Logger(label: "app.pantopus.ios.MomentsUploader")
    private static let ioQueue = DispatchQueue(label: "app.pantopus.ios.moments.uploader.io", qos: .utility)

    // MARK: - Posting

    /// The map has read the rings again: the posting rings that went live make way for the real ones.
    func clearLive() {
        postings.removeAll { $0.phase == .live }
    }

    /// Retry after a failure.
    func retry(_ id: String) {
        guard let index = postings.firstIndex(where: { $0.id == id }) else { return }
        postings[index].phase = .uploading
        cardStarts(id)
        run(id)
    }

    /// Give up on one: its files go. So do the parts after it of the same video: a video with a hole in it isn't
    /// wanted. The parts before it stay.
    func discard(_ id: String) {
        let gone = postings.first { $0.id == id }
        let later = postings.filter { $0.series != nil && $0.series == gone?.series && $0.part > (gone?.part ?? 0) }.map(\.id)
        defer { later.forEach(discard) }
        cardRemoved(id)
        tasks.removeValue(forKey: id)?.cancel()
        MomentsBackgroundUpload.shared.cancel(id)
        let momentId = postings.first { $0.id == id }?.momentId
        finish(id)
        // A Moment made but never uploaded would wait as "uploading" until it ends; delete it.
        if let momentId { Task { try? await MomentsAPI.send(MomentsEndpoints.delete(id: momentId)) } }
    }

    private func run(_ id: String) {
        tasks[id]?.cancel()
        tasks[id] = Task { [weak self] in
            await self?.carry(id)
        }
    }

    /// Sends the file with retries, then waits for the Moment to go live.
    private func carry(_ id: String) async {
        // The system gives a short time to finish in the background and says when it is up: the time is handed back
        // then. With nothing answering that call, the system ends the app instead (the upload itself goes on from the
        // outbox the next time the app is open).
        let hold = MomentsBackgroundHold()
        hold.id = UIApplication.shared.beginBackgroundTask(withName: "Moment upload") { hold.end() }
        defer { hold.end() }
        var attempt = 0
        while !Task.isCancelled {
            do {
                try await step(id)
                return
            } catch let failure as MomentsFailure where attempt < failure.retries {
                attempt += 1
                let delay = min(30.0, pow(2, Double(attempt)))
                try? await Task.sleep(for: .seconds(delay))
            } catch let failure as MomentsFailure {
                fail(id, failure)
                return
            } catch is CancellationError {
                return
            } catch {
                fail(id, .offline)
                return
            }
        }
    }

    private func step(_ id: String) async throws {
        guard let posting = postings.first(where: { $0.id == id }), let momentId = posting.momentId else { return }
        guard let prepared = media[id] ?? manifest(id)?.media else {
            finish(id)
            return
        }
        let uploaded = try await upload(id: id, momentId: momentId, media: prepared)
        // The file is in: nothing is left to remind about, whatever the picture check takes from here
        // (the wait for it can outlast the app's time in the background).
        MomentsUploadReminder.cancel(id)
        if uploaded.state == .checking { cardUploaded(id) }
        await settle(id, state: uploaded.state, momentId: momentId, shareAt: uploaded.sky.shareAt)
    }

    /// The file goes up in the background session. An upload an earlier run of the app started is
    /// joined (or its answer taken), not sent twice. A 401 means the token ran out on the way, which
    /// the session can't renew by itself: renewed here, then once more.
    private func upload(id: String, momentId: String, media: MomentPreparedMedia) async throws -> MomentDTO {
        let throttle = MomentsProgressThrottle()
        let progress: @Sendable (Double) -> Void = { fraction in
            guard throttle.shouldPublish(fraction) else { return }
            Task { @MainActor [weak self] in
                self?.update(id) { $0.progress = max($0.progress, fraction) }
                self?.cardProgress(id)
            }
        }
        var outcome: MomentUploadOutcome = if let earlier = await earlierUpload(id, progress: progress) {
            earlier
        } else {
            try await send(id: id, momentId: momentId, media: media, renewing: false, progress: progress)
        }
        if outcome.status == 401 {
            outcome = try await send(id: id, momentId: momentId, media: media, renewing: true, progress: progress)
            // The token just renewed was refused too: the session is over.
            if outcome.status == 401 { await AuthManager.shared.handleUnauthorized() }
        }
        if outcome.cancelled { throw CancellationError() }
        guard outcome.status != 0 else { throw MomentsFailure.offline }
        guard outcome.succeeded else { throw MomentsFailure(status: outcome.status, body: outcome.body) }
        update(id) { $0.progress = 1 }
        let bodyData = outcome.body
        let decoded = await Task.detached(priority: .userInitiated) {
            try? JSONDecoder().decode(MomentEnvelope.self, from: bodyData).moment
        }.value
        if let moment = decoded { return moment }
        // The file is in but its answer didn't come whole (it arrived with the app closed): read the Moment.
        return try await MomentsAPI.send(MomentsEndpoints.moment(id: momentId), as: MomentEnvelope.self).moment
    }

    /// What became of an upload that a run of the app before this one started: its answer when it ended
    /// while the app was closed, or the wait for it when the system is still carrying it.
    private func earlierUpload(_ id: String, progress: @escaping @Sendable (Double) -> Void) async -> MomentUploadOutcome? {
        let background = MomentsBackgroundUpload.shared
        if let ended = background.takeFinished(id) { return ended }
        guard pickedUp.remove(id) != nil else { return nil }
        if let joined = await background.join(id: id, progress: progress) { return joined }
        // The system hands over what ended while the app was closed a moment after launch.
        try? await Task.sleep(for: .milliseconds(700))
        return background.takeFinished(id)
    }

    private func send(
        id: String, momentId: String, media: MomentPreparedMedia, renewing: Bool, progress: @escaping @Sendable (Double) -> Void
    ) async throws -> MomentUploadOutcome {
        let folder = try Self.outboxRoot().appendingPathComponent(id, isDirectory: true)
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let request = try await MomentsBackgroundUpload.request(momentId: momentId, boundary: boundary, renewing: renewing)
        // The body stays in the folder while the system sends it; it goes with the folder.
        let body = try await Task.detached(priority: .userInitiated) {
            try MomentsUploadBody.write(media: media, folder: folder, boundary: boundary)
        }.value
        try Task.checkCancellation()
        // Should the app be swiped away now, iOS stops the transfer and nothing runs to say so: the reminder is set first.
        // A later part waits behind the ones before it: its reminder allows for them.
        MomentsUploadReminder.schedule(id, account: Self.signedInAccount, behind: postings.first { $0.id == id }?.part ?? 0)
        cardArmed(id)
        return await MomentsBackgroundUpload.shared.send(id: id, request: request, bodyFile: body, progress: progress)
    }

    /// Live: the map says so and reads the ring. Checking: waits for the picture
    /// check (a minute at most). Held: says so. Shared later (the Sky): says when it shares; it's on no map until then.
    private func settle(_ id: String, state: MomentState, momentId: String, shareAt: String?) async {
        var (state, shareAt) = (state, shareAt)
        if state == .checking {
            update(id) { $0.phase = .checking }
            for _ in 0..<30 where state == .checking && !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled else { return }
                if let reply: MomentEnvelope = try? await MomentsAPI.send(MomentsEndpoints.moment(id: momentId)) {
                    (state, shareAt) = (reply.moment.state, reply.moment.sky.shareAt)
                }
            }
        }
        // Discarded or signed out while waiting for the check: do not mark live or announce.
        guard !Task.isCancelled, postings.contains(where: { $0.id == id }) else { return }
        let hours = postings.first { $0.id == id }?.hours ?? 24
        let quiet = postings.first { $0.id == id }?.quiet ?? false
        if state == .held {
            notice = "Your Moment is waiting for a quick review before it shows."
            cardEnds(id, .held)
            finish(id)
        } else if state == .scheduled {
            cardEnds(id, .later, shareAt: shareAt)
            return waits(id, shareAt: quiet ? nil : shareAt)
        } else {
            cardEnds(id, state == .live ? .live : .uploaded)
            // The posting ring stays put until the map has the real ring (`clearLive`), so nothing jumps.
            update(id) {
                $0.phase = .live
                $0.progress = 1
            }
            removeFiles(id)
            if state == .live, !quiet {
                liveMomentId = momentId
                if let posting = postings.first(where: { $0.id == id }), !posting.noLocation {
                    liveSpot = CLLocationCoordinate2D(latitude: posting.latitude, longitude: posting.longitude)
                }
                announceLive(hours: hours)
            }
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(6))
                self?.postings.removeAll { $0.id == id && $0.phase == .live }
            }
        }
        finished += 1
    }

    private func announceLive(hours: Int) {
        liveNote = "Your Moment is live. \(Self.showsFor(hours: hours))"
        UINotificationFeedbackGenerator().notificationOccurred(.success)
    }

    private func fail(_ id: String, _ failure: MomentsFailure) {
        logger.warning("Moment upload stopped: \(failure.message)")
        switch failure {
        case .mediaTooLong, .mediaTooLarge, .mediaRejected, .unavailable, .ended, .notFound:
            // Trying again won't help: say why and let it go.
            notice = failure == .ended || failure == .notFound ? "Your Moment ended before its file went up." : failure.message
            cardFails(id, notice ?? failure.message)
            discard(id)
        default:
            update(id) { $0.phase = .failed(failure.message) }
            cardFails(id, failure.message)
        }
    }

    private func finish(_ id: String) {
        postings.removeAll { $0.id == id }
        removeFiles(id)
    }

    /// The upload's files and bookkeeping go; the posting ring is a separate matter.
    private func removeFiles(_ id: String) {
        MomentsUploadReminder.cancel(id)
        media.removeValue(forKey: id)
        tasks.removeValue(forKey: id)
        if let folder = try? Self.outboxRoot().appendingPathComponent(id, isDirectory: true) {
            Self.ioQueue.async { try? FileManager.default.removeItem(at: folder) }
        }
    }

    private func update(_ id: String, _ change: (inout MomentPosting) -> Void) {
        guard let index = postings.firstIndex(where: { $0.id == id }) else { return }
        change(&postings[index])
    }

    /// The picture of what's in outbox folder `id`: the photo itself, or the video's poster.
    static func picture(_ id: String, media: MomentPreparedMedia) -> URL? {
        guard let folder = try? outboxRoot().appendingPathComponent(id, isDirectory: true) else { return nil }
        return folder.appendingPathComponent(media.poster ?? media.file)
    }

    private static var signedInAccount: String? {
        guard case let .signedIn(user) = AuthManager.shared.state else { return nil }
        return user.id
    }
}

// MARK: - After a relaunch

extension MomentsUploader {
    /// Uploads the app was closed in the middle of, for the signed-in account, pick up again.
    func resume(account: String?) {
        guard !resumed, let account, let root = try? Self.outboxRoot() else { return }
        resumed = true
        MomentsBackgroundUpload.shared.start()
        let folders = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        var waiting: [MomentOutboxManifest] = []
        let unsent = MomentsUnsent.keptFolders()
        for folder in folders {
            guard let saved = manifest(folder.lastPathComponent) else {
                // Never made on the server: nothing to finish, unless Post was pressed (`MomentsUnsent`).
                if !unsent.contains(folder.lastPathComponent) { try? FileManager.default.removeItem(at: folder) }
                continue
            }
            if saved.account == account { waiting.append(saved) }
        }
        waiting.sort { ($0.series ?? $0.id, $0.part ?? 0) < ($1.series ?? $1.id, $1.part ?? 0) }
        for saved in waiting {
            let id = saved.id
            postings.append(MomentPosting(
                id: id,
                kind: saved.media.kind,
                momentId: saved.momentId,
                latitude: saved.latitude,
                longitude: saved.longitude,
                progress: 0,
                phase: .uploading,
                hours: saved.hours ?? 24,
                noLocation: saved.noLocation ?? false,
                picture: Self.picture(id, media: saved.media),
                series: saved.series,
                part: saved.part ?? 0,
                quiet: saved.quiet ?? false,
                later: saved.later ?? false
            ))
            pickedUp.insert(id)
            run(id)
        }
        cardsResumed()
        MomentsUnsent.shared.load(account: account)
    }

    private func save(id: String, momentId: String, media: MomentPreparedMedia) {
        guard case let .signedIn(user) = AuthManager.shared.state,
              let posting = postings.first(where: { $0.id == id }),
              let folder = try? Self.outboxRoot().appendingPathComponent(id, isDirectory: true) else { return }
        let manifest = MomentOutboxManifest(
            id: id,
            account: user.id,
            momentId: momentId,
            latitude: posting.latitude,
            longitude: posting.longitude,
            media: media,
            hours: posting.hours,
            noLocation: posting.noLocation,
            series: posting.series,
            part: posting.part,
            quiet: posting.quiet,
            later: posting.later
        )
        guard let data = try? JSONEncoder().encode(manifest) else { return }
        let destination = folder.appendingPathComponent("manifest.json")
        Self.ioQueue.async {
            try? data.write(to: destination, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }

    private func manifest(_ id: String) -> MomentOutboxManifest? {
        guard let folder = try? Self.outboxRoot().appendingPathComponent(id, isDirectory: true),
              let data = try? Data(contentsOf: folder.appendingPathComponent("manifest.json")) else { return nil }
        return try? JSONDecoder().decode(MomentOutboxManifest.self, from: data)
    }

    /// Sign-out: nothing of the last account's waits.
    func reset() {
        tasks.values.forEach { $0.cancel() }
        (tasks, media, pickedUp, postings) = ([:], [:], [], [])
        MomentsBackgroundUpload.shared.cancelAll()
        MomentsUploadReminder.cancelAll()
        PostingLiveActivityController.shared.removeAll()
        (plainNote, liveNote, liveSpot, liveMomentId, resumed) = (nil, nil, nil, nil, false)
        MomentsUnsent.shared.reset()
        if let root = try? Self.outboxRoot() { Self.ioQueue.async { try? FileManager.default.removeItem(at: root) } }
    }

    private static func outboxRoot() throws -> URL {
        let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let root = support.appendingPathComponent("MomentsOutbox", isDirectory: true)
        if !FileManager.default.fileExists(atPath: root.path) {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var excluded = root
            try? excluded.setResourceValues(values)
        }
        return root
    }
}

// MARK: - A video's parts

extension MomentsUploader {
    /// The Post sheet made a photo or video Moment, or one for each part of a long video: their files go up from
    /// here, in order (the session sends one at a time), each from its own outbox folder.
    func upload(parts: [MomentsUploadPart]) {
        let series = parts.count > 1 ? parts.first?.folderId : nil
        let block = parts.enumerated().map { index, part in
            MomentPosting(
                id: part.folderId,
                kind: part.moment.kind,
                momentId: part.moment.id,
                // With "Show the area instead" the pin is the area's point.
                latitude: part.moment.latitude,
                longitude: part.moment.longitude,
                progress: 0,
                phase: .uploading,
                hours: part.moment.hours,
                noLocation: part.moment.noLocation,
                picture: Self.picture(part.folderId, media: part.media),
                series: series,
                part: index,
                quiet: index < parts.count - 1,
                later: part.moment.sky.shareAt != nil
            )
        }
        postings.insert(contentsOf: block, at: 0)
        if let first = block.first { cardStarts(first.id) }
        for (posting, part) in zip(block, parts) {
            media[posting.id] = part.media
            save(id: posting.id, momentId: part.moment.id, media: part.media)
            run(posting.id)
        }
    }

    /// A long video's parts pin at one spot: the map draws the one going up now, the strip all of them.
    func showsPin(_ posting: MomentPosting) -> Bool {
        guard let series = posting.series else { return true }
        return !postings.contains { $0.series == series && $0.part < posting.part && $0.phase != .live }
    }
}

extension MomentsUploader {
    /// Shared later (the Sky): it waits, on no map, until its time. The map says when it shares and reads again.
    private func waits(_ id: String?, shareAt: String?) {
        if let id { finish(id) }
        if let at = MomentTime.parse(shareAt) { liveNote = SkyWords.scheduledNotice(at) }
        finished += 1
    }
}

// MARK: - Live at once, and in with the app closed

extension MomentsUploader {
    /// A new outbox folder for a Moment's files.
    static func newFolder() throws -> (id: String, url: URL) {
        let id = UUID().uuidString
        let url = try outboxRoot().appendingPathComponent(id, isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return (id, url)
    }

    /// A folder made for a Moment that won't be posted (Retake, the composer closed).
    static func discardFolder(_ id: String) {
        MomentsUnsent.shared.forget(id)
        guard let folder = try? outboxRoot().appendingPathComponent(id, isDirectory: true) else { return }
        ioQueue.async { try? FileManager.default.removeItem(at: folder) }
    }

    /// A text card is live the moment it's made: the map says so and reads its rings again.
    func wentLive(_ moment: MomentDTO) {
        if moment.state == .scheduled { return waits(nil, shareAt: moment.sky.shareAt) }
        liveMomentId = moment.id
        // A Moment with no location has no spot to bring into view.
        if !moment.noLocation { liveSpot = CLLocationCoordinate2D(latitude: moment.latitude, longitude: moment.longitude) }
        announceLive(hours: moment.hours)
        finished += 1
    }

    /// An upload ended with nobody waiting for it: it finished while the app was closed. When it went in and
    /// no posting ring is up for it, its files go and the map reads again; anything else waits for `resume`.
    func endedInBackground(_ id: String, succeeded: Bool) {
        guard !postings.contains(where: { $0.id == id }) else { return }
        let saved = manifest(id)
        // A long video's card has its last word when its last part is in.
        let card = saved?.quiet == true ? nil : saved?.series ?? id
        guard succeeded else { return cardEndsClosed(card, answer: nil, succeeded: false) }
        cardEndsClosed(card, answer: MomentsBackgroundUpload.shared.takeFinished(id)?.body, succeeded: true)
        removeFiles(id)
        finished += 1
    }
}
