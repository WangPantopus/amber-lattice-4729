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

    /// The photos about to be sent, and whose review it is.
    static func keep(reviewId: String, account: String, jpegs: [Data]) {
        guard let folder = folder(reviewId) else { return }
        let files = FileManager.default
        try? files.removeItem(at: folder)
        do {
            try files.createDirectory(at: folder, withIntermediateDirectories: true)
            try Data(account.utf8).write(to: folder.appendingPathComponent(ownerFile), options: .atomic)
            for (index, jpeg) in jpegs.enumerated() {
                try jpeg.write(to: folder.appendingPathComponent("\(index + 1).jpg"), options: .atomic)
            }
        } catch {
            logger.debug("review photos not kept: \(error)")
            try? files.removeItem(at: folder)
        }
    }

    /// The upload answered.
    static func clear(reviewId: String) {
        guard let folder = folder(reviewId) else { return }
        try? FileManager.default.removeItem(at: folder)
    }

    /// Sends what an upload cut short left behind, for this account only. A refusal (the review is gone, it has all
    /// the photos it can) ends it; anything else waits for the next opening.
    static func sendWaiting(account: String?) async {
        guard let account, !account.isEmpty, let root = Self.root else { return }
        let files = FileManager.default
        let folders = (try? files.contentsOfDirectory(at: root, includingPropertiesForKeys: [.creationDateKey])) ?? []
        for folder in folders {
            let made = (try? folder.resourceValues(forKeys: [.creationDateKey]))?.creationDate ?? .distantPast
            guard Date().timeIntervalSince(made) < lifetime, UUID(uuidString: folder.lastPathComponent) != nil else {
                try? files.removeItem(at: folder)
                continue
            }
            guard let owner = try? Data(contentsOf: folder.appendingPathComponent(ownerFile)),
                  String(data: owner, encoding: .utf8) == account else { continue }
            let jpegs = (1...5).compactMap { try? Data(contentsOf: folder.appendingPathComponent("\($0).jpg")) }
            guard !jpegs.isEmpty else {
                try? files.removeItem(at: folder)
                continue
            }
            if await sent(jpegs, to: folder.lastPathComponent) { try? files.removeItem(at: folder) }
        }
    }

    /// True when there is nothing left to send: they went, or the server will never take them.
    private static func sent(_ jpegs: [Data], to reviewId: String) async -> Bool {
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
