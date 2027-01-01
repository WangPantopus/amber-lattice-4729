//
//  ChatSearchContent.swift
//  Pantopus
//
//  P4.3 — Render models + text helpers for the Chat Search surface.
//  A `ChatSearchResult` is one matched conversation: the row shows the
//  conversation identity plus a snippet (the matched message body, or the
//  last-message preview when only the name matched) with the query term
//  highlighted. `matchedMessageId` is set only for body matches — it rides
//  the navigation hop so the conversation opens scrolled to that message.
//

import Foundation
import SwiftUI

/// One Chat Search result row — a single matched conversation.
public struct ChatSearchResult: Identifiable, Hashable, Sendable {
    /// Which conversation endpoint backs the thread, so the router can
    /// rebuild the typed destination (`.person` vs `.room`).
    public enum Kind: Sendable, Hashable {
        case dm
        case group
    }

    /// Stable id for the conversation — other-user id for `.dm`, room id
    /// for `.group`. Drives the navigation destination.
    public let conversationId: String
    public let kind: Kind
    public let displayName: String
    public let initials: String
    /// The other person's photo in a one-to-one conversation; initials show without one.
    public let avatarURL: URL?
    public let identityChip: ConversationIdentityChip?
    public let verified: Bool
    /// The snippet to render under the name. For a body match this is a
    /// window around the matched message text; for a name-only match it
    /// is the conversation's last-message preview.
    public let snippet: String
    /// Set when the match came from a message body — the id of that
    /// message, used to scroll the conversation to it. `nil` for
    /// name-only matches (the conversation opens at the latest message).
    public let matchedMessageId: String?
    /// The active query, carried so the row can highlight occurrences
    /// without the shell having to thread it through separately.
    public let query: String

    public var id: String {
        "\(conversationId)|\(matchedMessageId ?? "name")"
    }

    public init(
        conversationId: String,
        kind: Kind,
        displayName: String,
        initials: String,
        avatarURL: URL? = nil,
        identityChip: ConversationIdentityChip?,
        verified: Bool,
        snippet: String,
        matchedMessageId: String?,
        query: String
    ) {
        self.conversationId = conversationId
        self.kind = kind
        self.displayName = displayName
        self.initials = initials
        self.avatarURL = avatarURL
        self.identityChip = identityChip
        self.verified = verified
        self.snippet = snippet
        self.matchedMessageId = matchedMessageId
        self.query = query
    }
}

/// Pure text helpers for matching, snippet-windowing, and highlight
/// rendering. Kept free of view state so the matching rules are unit
/// testable and mirror 1:1 with the Android `ChatSearchText` helper.
public enum ChatSearchText {
    /// Whether anything in `haystack` is marked for `query`.
    public static func matches(_ haystack: String, query: String) -> Bool {
        !places(of: query, in: haystack).isEmpty
    }

    /// Left out beside other words, as on the server (backend/utils/typedWords.js).
    private static let filler: Set = ["a", "an", "and", "at", "by", "for", "from", "in", "my", "of", "on", "or", "the", "to", "with"]

    /// Where `query` is in `text`, in order: as typed or, where its words are in another order, each of them. Case,
    /// accents and the kind of apostrophe don't matter, as in the search itself.
    private static func places(of query: String, in text: String) -> [Range<Int>] {
        let said = SearchWords.withOneApostrophe(text)
        let typed = SearchWords.withOneApostrophe(query).trimmingCharacters(in: .whitespacesAndNewlines)
        let whole = places(ofEach: [typed], in: said)
        guard whole.isEmpty else { return whole }
        let words = typed.split(whereSeparator: \.isWhitespace).map { $0.trimmingCharacters(in: .punctuationCharacters) }
        let telling = words.filter { !filler.contains($0.lowercased()) }
        return places(ofEach: telling.contains { !$0.isEmpty } ? telling : words, in: said)
    }

    private static func places(ofEach words: [String], in text: String) -> [Range<Int>] {
        var found: [Range<Int>] = []
        for word in words where !word.isEmpty {
            var rest = text.startIndex..<text.endIndex
            while let place = text.range(of: word, options: [.caseInsensitive, .diacriticInsensitive], range: rest) {
                let start = text.distance(from: text.startIndex, to: place.lowerBound)
                found.append(start..<start + text.distance(from: place.lowerBound, to: place.upperBound))
                rest = place.upperBound..<text.endIndex
            }
        }
        // Two words can share letters ("rage" in "garage"): one place.
        return found.sorted { $0.lowerBound < $1.lowerBound }.reduce(into: []) { places, next in
            if let last = places.last, next.lowerBound <= last.upperBound {
                places[places.count - 1] = last.lowerBound..<max(last.upperBound, next.upperBound)
            } else {
                places.append(next)
            }
        }
    }

    /// Build a snippet around the match, or the longest of its words. Short bodies are
    /// returned whole; long bodies are windowed with leading/trailing
    /// ellipses so the matched term stays visible in the row's two lines.
    public static func snippet(from body: String, matching query: String, maxLength: Int = 90) -> String {
        let collapsed = body
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "\n", with: " ")
        guard collapsed.count > maxLength else { return collapsed }
        guard let match = places(of: query, in: collapsed).max(by: { $0.count < $1.count }) else {
            return String(collapsed.prefix(maxLength)) + "…"
        }
        let lead = 24
        let startOffset = max(0, match.lowerBound - lead)
        let start = collapsed.index(collapsed.startIndex, offsetBy: startOffset)
        let window = collapsed[start...]
        let truncated = window.prefix(maxLength)
        let prefix = startOffset > 0 ? "…" : ""
        let suffix = truncated.endIndex < window.endIndex ? "…" : ""
        return prefix + String(truncated) + suffix
    }

    /// Render `text` as an `AttributedString` with `query`, or each of its
    /// words, emphasized. Built as escaped inline Markdown
    /// so Swift 6 strict concurrency does not emit key-path Sendable
    /// warnings for direct `AttributedString` attribute writes.
    public static func highlighted(_ text: String, query: String) -> AttributedString {
        let marks = places(of: query, in: text)
        guard !marks.isEmpty else { return AttributedString(text) }

        let letters = Array(text)
        var markdown = ""
        var done = 0
        // Marks alone ("?") aren't bold: Markdown leaves its asterisks beside them.
        for mark in marks where letters[mark].contains(where: { $0.isLetter || $0.isNumber }) {
            markdown += escapedMarkdown(String(letters[done..<mark.lowerBound]))
            markdown += "**\(escapedMarkdown(String(letters[mark])))**"
            done = mark.upperBound
        }
        markdown += escapedMarkdown(String(letters[done...]))
        return (try? AttributedString(
            markdown: markdown,
            options: AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        )) ?? AttributedString(text)
    }

    private static func escapedMarkdown(_ text: String) -> String {
        let special = "\\`*_{}[]<>()#+-.!|"
        return text.reduce(into: "") { result, character in
            if special.contains(character) {
                result.append("\\")
            }
            result.append(character)
        }
    }
}
