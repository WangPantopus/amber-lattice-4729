//
//  ReviewPhotoOutbox.swift
//  Pantopus
//
//  A posted review's photos while they are on their way (business Wave C).
//  They are kept on the phone only for as long as the upload runs. If the app
//  is closed before it answers, the next opening sends the same bytes again,
//  which adds nothing twice (`POST /api/upload/review-media/:reviewId`). Once
//  the upload has answered, the review sheet itself offers another try.
//

import Foundation
import Logging

@MainActor
enum ReviewPhotoOutbox {
    private static let logger = Logger(label: "app.pantopus.ios.ReviewPhotoOutbox")
    /// The reviews whose photos the review sheet is sending now: those are left to it.
    private static var fromSheet: Set<String> = []

    /// The photos about to be sent, and whose review it is.
    static func keep(reviewId: String, account: String, jpegs: [Data]) async {
        let id = reviewId.lowercased()
        let owner = account.lowercased()
        fromSheet.insert(id)
        let kept = await Task.detached(priority: .userInitiated) {
            ReviewPhotoFiles.write(jpegs, reviewId: id, account: owner)
        }.value
        if !kept { logger.debug("review photos not kept") }
    }

    /// The upload answered.
    static func clear(reviewId: String) {
        let id = reviewId.lowercased()
        fromSheet.remove(id)
        ReviewPhotoFiles.remove(id)
    }

    /// Sends what an upload cut short left behind, for this account only. A refusal (the review is gone, it has all
    /// the photos it can) ends it; anything else waits for the next opening. It stops when someone else signs in or
    /// this one signs out: what is left is still this account's, for its next opening.
    static func sendWaiting(account: String?) async {
        guard let account = account?.lowercased(), !account.isEmpty else { return }
        let waiting = await Task.detached(priority: .utility) { ReviewPhotoFiles.waiting(for: account) }.value
        for id in waiting {
            guard isStill(account) else { return }
            guard !fromSheet.contains(id) else { continue }
            let jpegs = await Task.detached(priority: .utility) { ReviewPhotoFiles.read(id) }.value
            // The read takes a moment: asked again, so photos never go out under a sign-in that came during it.
            guard isStill(account) else { return }
            guard !fromSheet.contains(id) else { continue }
            guard await sent(jpegs, to: id) else { continue }
            // An answer that came after the account changed says nothing about these photos, and the sheet's own
            // upload keeps its copy until it has answered.
            if isStill(account), !fromSheet.contains(id) { ReviewPhotoFiles.remove(id) }
        }
    }

    /// The account these photos belong to is the one signed in, and nothing has stopped this run.
    private static func isStill(_ account: String) -> Bool {
        guard !Task.isCancelled, case let .signedIn(user) = AuthManager.shared.state else { return false }
        return user.id.lowercased() == account
    }

    /// True when there is nothing left to send: they went, or the server will never take them.
    private static func sent(_ jpegs: [Data], to reviewId: String) async -> Bool {
        guard !jpegs.isEmpty else { return true }
        do {
            try await MultipartUploader.shared.uploadReviewPhotos(reviewId: reviewId, jpegs: jpegs)
            return true
        } catch {
            logger.debug("review photos not sent: \(error)")
            // Too many at once, or it took too long, is worth another opening; any other refusal is final.
            if case let .clientError(status, _) = error as? APIError { return status != 429 && status != 408 }
            return false
        }
    }
}

/// The files themselves; nothing here needs the main thread.
private enum ReviewPhotoFiles {
    /// Photos nobody came back for are dropped.
    private static let lifetime: TimeInterval = 7 * 24 * 3600
    private static let ownerFile = "account"

    /// In the caches, so it is never in a backup.
    private static var root: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appendingPathComponent("review-photos", isDirectory: true)
    }

    /// A review's id is a UUID; anything else names no folder.
    private static func folder(_ reviewId: String) -> URL? {
        guard UUID(uuidString: reviewId) != nil else { return nil }
        return root?.appendingPathComponent(reviewId.lowercased(), isDirectory: true)
    }

    /// False when they couldn't be written; nothing is left behind then.
    static func write(_ jpegs: [Data], reviewId: String, account: String) -> Bool {
        guard let folder = folder(reviewId) else { return false }
        let files = FileManager.default
        try? files.removeItem(at: folder)
        do {
            try files.createDirectory(at: folder, withIntermediateDirectories: true)
            try Data(account.utf8).write(to: folder.appendingPathComponent(ownerFile), options: .atomic)
            for (index, jpeg) in jpegs.enumerated() {
                try jpeg.write(to: folder.appendingPathComponent("\(index + 1).jpg"), options: .atomic)
            }
            return true
        } catch {
            try? files.removeItem(at: folder)
            return false
        }
    }

    static func remove(_ reviewId: String) {
        guard let folder = folder(reviewId) else { return }
        try? FileManager.default.removeItem(at: folder)
    }

    /// The reviews of this account that have photos waiting. What nobody came back for, and anything that isn't a
    /// review's folder, is dropped on the way.
    static func waiting(for account: String) -> [String] {
        guard let root else { return [] }
        let files = FileManager.default
        let folders = (try? files.contentsOfDirectory(at: root, includingPropertiesForKeys: [.creationDateKey])) ?? []
        return folders.compactMap { folder -> String? in
            let made = (try? folder.resourceValues(forKeys: [.creationDateKey]))?.creationDate ?? .distantPast
            guard Date().timeIntervalSince(made) < lifetime, UUID(uuidString: folder.lastPathComponent) != nil else {
                try? files.removeItem(at: folder)
                return nil
            }
            guard let owner = try? Data(contentsOf: folder.appendingPathComponent(ownerFile)),
                  String(data: owner, encoding: .utf8)?.lowercased() == account else { return nil }
            return folder.lastPathComponent
        }
    }

    static func read(_ reviewId: String) -> [Data] {
        guard let folder = folder(reviewId) else { return [] }
        return (1...5).compactMap { try? Data(contentsOf: folder.appendingPathComponent("\($0).jpg")) }
    }
}
