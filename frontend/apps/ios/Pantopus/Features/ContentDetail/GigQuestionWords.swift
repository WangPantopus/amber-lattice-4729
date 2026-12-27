//
//  GigQuestionWords.swift
//  Pantopus
//
//  Who asked a task's question, who answered it and how long ago, in words.
//

import Foundation

enum GigQuestionWords {
    static func asker(_ user: GigQuestionUser?) -> String {
        // No asker means the person has deleted their account; their question stays.
        guard let user else { return "Former member" }
        if let display = user.displayName, !display.isEmpty { return display }
        if let name = user.name, !name.isEmpty { return name }
        let parts = [user.firstName, user.lastName].compactMap { $0 }.filter { !$0.isEmpty }
        if !parts.isEmpty { return parts.joined(separator: " ") }
        return user.username ?? "Someone nearby"
    }

    static func answerer(_ question: GigQuestionDTO) -> String {
        if let display = question.answererDisplayName, !display.isEmpty { return display }
        if let answerer = question.answerer {
            if let display = answerer.displayName, !display.isEmpty { return display }
            if let name = answerer.name, !name.isEmpty { return name }
            if let username = answerer.username, !username.isEmpty { return username }
        }
        return "Poster"
    }

    static func when(_ iso: String?) -> String? {
        guard let iso else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
        guard let date else { return nil }
        let interval = Date().timeIntervalSince(date)
        if interval < 60 { return "now" }
        if interval < 3600 { return "\(Int(interval / 60))m ago" }
        if interval < 86400 { return "\(Int(interval / 3600))h ago" }
        if interval < 604_800 { return "\(Int(interval / 86400))d ago" }
        return "\(Int(interval / 604_800))w ago"
    }
}
