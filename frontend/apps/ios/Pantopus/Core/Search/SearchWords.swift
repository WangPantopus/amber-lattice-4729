//
//  SearchWords.swift
//  Pantopus
//
//  The words typed into a box that narrows a list this phone already holds, and what a search that couldn't be read
//  says. Searches the server answers match words on the server.
//

import Foundation

/// The words typed, matched in any order whatever their case, accents and apostrophes: "lee ann" finds "Ann Lee",
/// "garcia" finds "García" and "o’brien" finds "O'Brien".
struct SearchWords: Equatable {
    private let words: [String]

    init(_ typed: String) {
        words = Self.withOneApostrophe(typed).split(whereSeparator: \.isWhitespace).map(String.init)
    }

    /// Nothing is typed.
    var isEmpty: Bool {
        words.isEmpty
    }

    /// Every word typed is somewhere in `texts`. Nothing typed matches everything.
    func match(_ texts: String?...) -> Bool {
        match(texts)
    }

    func match(_ texts: [String?]) -> Bool {
        guard !words.isEmpty else { return true }
        let said = Self.withOneApostrophe(texts.compactMap(\.self).joined(separator: " "))
        return words.allSatisfy(said.localizedStandardContains)
    }

    /// Every word typed begins one of `name`'s words: "al" finds "Alan" and not "Sally".
    func begin(_ name: String) -> Bool {
        let said = Self.withOneApostrophe(name).split(whereSeparator: \.isWhitespace)
        return words.allSatisfy { word in
            said.contains { $0.range(of: word, options: [.anchored, .caseInsensitive, .diacriticInsensitive]) != nil }
        }
    }

    /// The keyboard types ’ where a name was saved with ', and the other way round.
    private static func withOneApostrophe(_ text: String) -> String {
        String(text.map { "\u{2019}\u{2018}\u{02BC}\u{0060}\u{00B4}".contains($0) ? "'" : $0 })
    }
}

/// What a search that couldn't be read says.
enum SearchFailure {
    static let words = "Couldn't search. Try again."

    /// `fallback`, or the server's own sentence when it asks the person to slow down (429).
    static func words(for error: any Error, or fallback: String = words) -> String {
        guard let failure = error as? APIError, case .clientError(429, _) = failure else { return fallback }
        return failure.errorDescription ?? fallback
    }
}
