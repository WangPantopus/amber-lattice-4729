//
//  PostPhotoMark.swift
//  Pantopus
//
//  "Photo taken here", the words on a post its author's own photo or video placed: the server's `location_basis` and
//  `photo_taken_at` (`backend/routes/posts.js`, `photoBasisFields`). The feed, a post open for editing and the composer's
//  preview all say it with these.
//

import Foundation

public enum PostPhotoMark {
    /// "Photo taken here", with the day it was taken once that's more than a week ago. Nil for a post no photo placed.
    public static func label(basis: String?, takenAt: String?, now: Date = Date()) -> String? {
        guard basis == "photo" else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let taken = takenAt.flatMap { parser.date(from: $0) ?? ISO8601DateFormatter().date(from: $0) }
        return label(takenAt: taken, now: now)
    }

    /// The same words for a photo that hasn't gone out yet.
    public static func label(takenAt: Date?, now: Date = Date()) -> String {
        guard let takenAt, now.timeIntervalSince(takenAt) > 7 * 86400 else { return "Photo taken here" }
        let formatter = DateFormatter()
        formatter.locale = .current
        let sameYear = Calendar.current.isDate(takenAt, equalTo: now, toGranularity: .year)
        formatter.setLocalizedDateFormatFromTemplate(sameYear ? "MMMd" : "MMMyyyy")
        return "Photo taken here \(sameYear ? "on" : "in") \(formatter.string(from: takenAt))"
    }
}
