//
//  MomentsUnsent.swift
//  Pantopus
//
//  A Moment that never left. Post makes it on the server first; from then on its file goes up by itself, also after
//  the app was closed (`MomentsUploader`). With no connection that first step fails: the composer stays and says so, but
//  closing the app then lost the photo and its words. So what Post sends is written down before it goes, and forgotten
//  once the server has it or the person lets it go. What is left is offered again for a day, as on the website
//  (`momentOutbox.ts`), in a card over Pulse's list. It pins where it was made, never where the person is by then.
//

import CoreLocation
import Foundation
import Observation

/// What Post was about to send: its requests in order (a long video has one for each part), each with its files.
struct MomentUnsent: Codable, Equatable, Identifiable {
    struct Part: Codable, Equatable {
        /// The create request, as it goes out.
        var body: [String: JSONValue]
        /// Its outbox folder and what is in it; nil for a text card.
        let folderId: String?
        let media: MomentPreparedMedia?
    }

    /// One request as Post is about to send it.
    struct Sending {
        let endpoint: Endpoint
        var folderId: String?
        var media: MomentPreparedMedia?
    }

    /// The first part's outbox folder; a text card's request id.
    let id: String
    let account: String
    let created: Date
    let parts: [Part]
    /// The Studio's recorded sound isn't kept: the card says so.
    let losesSound: Bool

    /// Its caption, or a text card's words.
    var words: String? {
        for key in ["caption", "text"] {
            if case let .string(words)? = parts.first?.body[key], !words.isEmpty { return words }
        }
        return nil
    }
}

@Observable
@MainActor
final class MomentsUnsent {
    static let shared = MomentsUnsent()

    /// What the last run of the app left, oldest first.
    private(set) var waiting: [MomentUnsent] = []
    /// The one on its way now.
    private(set) var sending: String?
    /// Why the last try didn't go.
    private(set) var problem: String?
    /// The one a composer's Post wrote down and the server doesn't have yet: closing the composer asks first.
    private(set) var out: String?

    /// What "Discard this Moment?" says of one that couldn't be sent.
    static let discardLoses = "It hasn't been posted. It won't be saved."
    /// How long one is kept.
    private static let day: TimeInterval = 24 * 60 * 60
    /// Words pin where the person is: another try goes only from about the same spot (as on the website).
    private static let sameSpotMeters: CLLocationDistance = 50
    private static let ioQueue = DispatchQueue(label: "app.pantopus.ios.moments.unsent.io", qos: .utility)

    // MARK: - While Post is out

    /// Written down before its first request goes. The same Post again replaces it.
    func keep(id: String, parts: [MomentUnsent.Sending], losesSound: Bool) {
        guard case let .signedIn(user) = AuthManager.shared.state, let root = try? Self.root() else { return }
        let kept = parts.compactMap { part -> MomentUnsent.Part? in
            guard let request = part.endpoint.body, let data = try? JSONEncoder().encode(AnyEncodable(request)),
                  let body = try? JSONDecoder().decode([String: JSONValue].self, from: data) else { return nil }
            return MomentUnsent.Part(body: body, folderId: part.folderId, media: part.media)
        }
        guard kept.count == parts.count else { return }
        let unsent = MomentUnsent(id: id, account: user.id, created: Date(), parts: kept, losesSound: losesSound)
        guard let data = try? JSONEncoder().encode(unsent) else { return }
        let fileURL = Self.file(id, in: root)
        Self.ioQueue.async {
            try? data.write(to: fileURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
        out = id
    }

    /// The server has it, or the person let it go. Its files are not this list's to remove.
    func forget(_ id: String) {
        if out == id { out = nil }
        waiting.removeAll { $0.id == id }
        if let root = try? Self.root() {
            let fileURL = Self.file(id, in: root)
            Self.ioQueue.async {
                try? FileManager.default.removeItem(at: fileURL)
            }
        }
    }

    // MARK: - After a restart

    /// The outbox folders kept for a Moment the server never made.
    static func keptFolders() -> Set<String> {
        Set(all().flatMap { $0.parts.compactMap(\.folderId) })
    }

    /// Those of `account` from the last day; older ones go, with their files. Another account's wait for it.
    func load(account: String) {
        let kept = Self.all()
        for old in kept where Date().timeIntervalSince(old.created) > Self.day {
            discard(old)
        }
        waiting = kept
            .filter { $0.account == account && Date().timeIntervalSince($0.created) <= Self.day }
            .sorted { $0.created < $1.created }
    }

    func discard(_ unsent: MomentUnsent) {
        forget(unsent.id)
        unsent.parts.compactMap(\.folderId).forEach(MomentsUploader.discardFolder)
        problem = nil
    }

    /// Sign-out: nothing of the last account's waits.
    func reset() {
        (waiting, sending, problem, out) = ([], nil, nil, nil)
        if let root = try? Self.root() {
            Self.ioQueue.async {
                try? FileManager.default.removeItem(at: root)
            }
        }
    }

    /// "Continue sharing": the Moment is made now, and its file goes up as any other's.
    func send(_ unsent: MomentUnsent) async {
        guard sending == nil else { return }
        (sending, problem) = (unsent.id, nil)
        defer { sending = nil }
        var made: [MomentDTO] = []
        for part in unsent.parts {
            do {
                try await made.append(make(part))
            } catch {
                problem = (error as? MomentsFailure ?? .offline).message
                return
            }
        }
        forget(unsent.id)
        if let last = made.last { ReinventedOwnPost.shared.made(moment: last.id) }
        let files = zip(made, unsent.parts).compactMap { moment, part -> MomentsUploadPart? in
            guard let folderId = part.folderId, let media = part.media else { return nil }
            return MomentsUploadPart(moment: moment, media: media, folderId: folderId)
        }
        if files.isEmpty {
            made.first.map(MomentsUploader.shared.wentLive)
        } else {
            MomentsUploader.shared.upload(parts: files)
        }
    }

    /// Its own request first: one whose answer was lost comes back as the Moment it made. A fix that is out of date by
    /// now, or a time to share that has passed, is put right once.
    private func make(_ part: MomentUnsent.Part) async throws -> MomentDTO {
        var body = part.body
        for _ in 0..<2 {
            do {
                return try await Self.create(body)
            } catch MomentsFailure.locationTooOld {
                body = try await Self.placed(body, hasFile: part.media != nil)
            } catch MomentsFailure.shareTimePassed {
                body["share_later"] = .string("1h")
            }
        }
        return try await Self.create(body)
    }

    private static func create(_ body: [String: JSONValue]) async throws -> MomentDTO {
        let endpoint = Endpoint(method: .post, path: "/api/moments", body: body)
        return try await MomentsAPI.send(endpoint, as: MomentEnvelope.self).moment
    }

    /// The request with a place the server takes today. A photo or video pins where it was made, as one from the album
    /// does; what only a shot sent at once can say (the Live mark, the weather, where the camera pointed) goes. Words pin
    /// where the person is, so they go again only from the same spot.
    private static func placed(_ old: [String: JSONValue], hasFile: Bool) async throws -> [String: JSONValue] {
        guard case let .object(place)? = old["location"], case let .number(latitude)? = place["latitude"],
              case let .number(longitude)? = place["longitude"] else { throw MomentsFailure.locationTooOld }
        var body = old
        for key in ["taken_here", "show_weather", "heading"] {
            body[key] = nil
        }
        if hasFile {
            let at = body.removeValue(forKey: "taken_at") ?? place["fix_at"] ?? .string(MomentTime.string(Date()))
            body["location"] = .object([
                "source": .string("capture"), "latitude": .number(latitude), "longitude": .number(longitude), "taken_at": at
            ])
            return body
        }
        guard let here = await DeviceLocationProvider.shared.requestCurrent(timeoutSeconds: 8) else {
            throw MomentsFailure.other("Turn on location to share this Moment.")
        }
        let away = CLLocation(latitude: here.latitude, longitude: here.longitude)
            .distance(from: CLLocation(latitude: latitude, longitude: longitude))
        guard away <= sameSpotMeters else {
            throw MomentsFailure.other("This Moment belongs to the place you wrote it. Go back there to share it, or discard it.")
        }
        body["location"] = .object([
            "source": .string("gps"), "latitude": .number(here.latitude), "longitude": .number(here.longitude),
            "fix_at": .string(MomentTime.string(Date()))
        ])
        return body
    }

    // MARK: - Its files

    private static func root() throws -> URL {
        let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        var root = support.appendingPathComponent("MomentsUnsent", isDirectory: true)
        if !FileManager.default.fileExists(atPath: root.path) {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? root.setResourceValues(values)
        }
        return root
    }

    private static func file(_ id: String, in root: URL) -> URL {
        root.appendingPathComponent("\(id).json")
    }

    private static func all() -> [MomentUnsent] {
        guard let root = try? root() else { return [] }
        let files = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        return files.compactMap { file in
            (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(MomentUnsent.self, from: $0) }
        }
    }
}
