//
//  CardSheetSearch.swift
//  Pantopus
//
//  What the words someone types may mean: the card they came for, who it is
//  for, or the card for any occasion with their own words on it. The same
//  rules as the website (`components/mailbox/cards/cardSearch.ts`); a change
//  to one is a change to both. All of it happens on this phone: what someone
//  types is never sent, kept or counted.
//

import Foundation

struct CardSheetSearch {
    /// What a search found.
    struct Found: Equatable {
        /// Who the words name: `said` as it's read back ("your sister", "Mom"), `name` when it can go on the envelope.
        struct Person: Equatable {
            let said: String
            let name: String?
        }

        /// The card for any occasion, for what has none of its own yet or isn't known here. `says` is what to write on
        /// it; empty for a hard day, where nobody's words are put on it for them. `quiet`: it begins with a quiet picture.
        /// `kind`: the occasion it stands in for, when it's one of ours.
        struct Own: Equatable {
            var name = ""
            var says = ""
            var quiet = false
            var kind: String?
        }

        /// The cards there are for it, best first.
        var kinds: [CardSheetList.Kind] = []
        var person: Person?
        var own: Own?
        /// `own` is the answer, and `kinds` only come close.
        var ownFirst = false
    }

    private struct Term {
        let words: [String]
        let isName: Bool
    }

    private struct Entry {
        let kind: CardSheetList.Kind?
        let later: CardSheetList.Later?
        let order: Int
        let terms: [Term]
        let not: Set<String>

        var name: String {
            kind?.name ?? later?.name ?? ""
        }
    }

    private struct Who {
        let row: CardSheetList.Person
        let words: Set<String>
        let names: Set<String>
    }

    /// `full`: all of one term is there; `whole`: and nothing else is said; `words`: the ones it goes by.
    private struct Match {
        var score = 0
        var full = false
        var whole = false
        var words: Set<String> = []
    }

    private struct Scored {
        let entry: Entry
        let match: Match
    }

    /// The words typed, sorted into who it's for and what it's for.
    private struct Typed {
        let words: [String]
        /// The ones that name somebody, each once.
        let whos: [String]
        let someone: Who?
        /// Without the words that say nothing.
        let telling: [String]
        /// And without the ones that name somebody.
        let said: [String]
    }

    let sheet: CardSheetList
    private let entries: [Entry]
    private let filler: Set<String>
    private let people: [Who]
    /// The words of the occasions' own names: "mothers day" is a day, not somebody's mother.
    private let named: Set<String>

    init(_ sheet: CardSheetList) {
        self.sheet = sheet
        let filler = Set(Self.words(of: sheet.filler))
        /// A term's own small words don't have to be typed ("Fourth of July", "sorry for your loss").
        func term(_ text: String, isName: Bool = false) -> Term {
            let all = Self.words(of: text)
            let telling = all.filter { !filler.contains($0) }
            return Term(words: telling.isEmpty ? all : telling, isName: isName)
        }
        func terms(_ name: String, _ words: String?) -> [Term] {
            ([term(name, isName: true)] + Self.list(words).map { term($0) }).filter { !$0.words.isEmpty }
        }
        entries = sheet.kinds.enumerated().map { index, kind in
            Entry(kind: kind, later: nil, order: index, terms: terms(kind.name, kind.words), not: Self.wordSet(kind.not))
        } + sheet.later.enumerated().map { index, later in
            Entry(kind: nil, later: later, order: 100 + index, terms: terms(later.name, later.words), not: Self.wordSet(later.not))
        }
        people = sheet.people.map { Who(row: $0, words: Self.wordSet($0.words), names: Self.wordSet($0.name)) }
        named = Set((sheet.kinds.map(\.name) + sheet.later.map(\.name)).flatMap { Self.words(of: $0) })
        self.filler = filler
    }
}

// MARK: - Searching

extension CardSheetSearch {
    /// What someone typed: the cards it may be for, who it's for, and the card for any occasion with their words on it.
    /// Nil while it says nothing.
    func find(_ text: String, today: String, limit: Int = 40) -> Found? {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let typed = sort(text)
        // Another alphabet: their words, as they are.
        guard !typed.words.isEmpty else {
            let words = Self.asWritten(text, person: [], limit: limit)
            return Found(own: Found.Own(name: words, says: words), ownFirst: true)
        }
        // One letter tells nothing yet.
        guard typed.words.joined().count >= 2 else { return nil }

        let scored = entries
            .filter { !isExcluded($0, typed) }
            .map { Scored(entry: $0, match: Self.match($0, typed)) }
            .filter { $0.match.score > 0 }
            .sorted(by: Self.isBetter)
        if typed.said.isEmpty, !scored.contains(where: \.match.full) {
            return forSomeone(typed, today: today)
        }
        let words = Self.asWritten(text, person: Set(typed.whos), limit: limit)
        return answer(scored, typed, theirs: Found.Own(name: words, says: words))
    }

    /// Whether a search across all of Pantopus is for a card to send, and which: "birthday card", "a card for mom",
    /// "good luck card", or just the name of an occasion there is a card for ("Valentine's Day"). `.any`: any card
    /// ("cards"). Nil when it isn't: "gift card", "business cards", or anything else that only shares a word with one.
    func asked(_ text: String, today: String) -> Asked? {
        let words = Self.words(of: text)
        let asked = words.contains { ["card", "cards", "ecard", "ecards"].contains($0) }
        let other = Self.wordSet(sheet.otherCards)
        if asked, words.contains(where: other.contains) { return nil }
        let found = find(text, today: today)
        if asked { return found.map(Asked.found) ?? .any }
        // Without the word, only the name of a day there is a card for: "birthday cake" and "moving" are looking for
        // something else.
        guard let found, let first = found.kinds.first, !found.ownFirst, bare(text) == bare(first.name) else { return nil }
        return .found(found)
    }

    enum Asked: Equatable {
        case found(Found)
        case any
    }

    /// A name without its small words and its last "s" ("Valentine's Day" and "valentine" are one).
    private func bare(_ name: String) -> String {
        let words = Self.words(of: name).filter { !filler.contains($0) }.joined(separator: " ")
        return words.hasSuffix("s") ? String(words.dropLast()) : words
    }

    private func isExcluded(_ entry: Entry, _ typed: Typed) -> Bool {
        typed.words.contains(where: entry.not.contains)
    }

    /// "sister", "sisters" and "sister's", but not "mothers", which is a day's name.
    private func person(_ word: String) -> Who? {
        if let who = people.first(where: { $0.words.contains(word) }) { return who }
        guard word.hasSuffix("s"), !named.contains(word) else { return nil }
        let one = String(word.dropLast())
        return people.first { $0.words.contains(one) }
    }

    private func sort(_ text: String) -> Typed {
        let words = Self.words(of: withoutPossessives(text))
        var whos: [String] = []
        for word in words where person(word) != nil && !whos.contains(word) {
            whos.append(word)
        }
        let telling = words.filter { !filler.contains($0) }
        return Typed(
            words: words,
            whos: whos,
            someone: whos.first.flatMap(person),
            telling: telling,
            said: telling.filter { person($0) == nil }
        )
    }

    /// "sister's" is "sister"; "mother's" stays, being a day's name.
    private func withoutPossessives(_ text: String) -> String {
        guard let pattern = try? NSRegularExpression(pattern: "(\\p{L}+)['’]s(?!\\p{L})") else { return text }
        var out = text
        for match in pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
            guard let whole = Range(match.range, in: text), let part = Range(match.range(at: 1), in: text) else { continue }
            let one = Self.plain(String(text[part]))
            if people.contains(where: { $0.words.contains(one) }), !named.contains(one + "s") {
                out.replaceSubrange(whole, with: text[part])
            }
        }
        return out
    }

    /// Who it's for, when it is one person and not part of what it's called ("new mom").
    private func who(in typed: Typed, called: Set<String> = []) -> Found.Person? {
        guard let someone = typed.someone, typed.whos.count == 1, let word = typed.whos.first, !called.contains(word) else { return nil }
        let one = someone.words.contains(word) ? word : String(word.dropLast())
        if " \(typed.words.joined(separator: " ")) ".contains(" in law ") { return Found.Person(said: "your \(one)-in-law", name: nil) }
        guard someone.names.contains(one) else { return Found.Person(said: "your \(one)", name: nil) }
        return Found.Person(said: Self.capital(one), name: Self.capital(one))
    }

    /// Only somebody, or nothing that tells: what they're usually sent, a near day first.
    private func forSomeone(_ typed: Typed, today: String) -> Found? {
        guard let someone = typed.someone, let word = typed.whos.first else { return nil }
        let usual = someone.row.usual.split(separator: " ").map(String.init)
        let near = sheet.comingUp(today: today).filter { kind in
            usual.contains(kind.kind) || (kind.fits ?? "").split(separator: " ").contains { $0 == someone.row.id }
        }
        let rest = usual.compactMap { id in sheet.kinds.first { $0.kind == id && $0.open && !near.contains($0) } }
        let kinds = (near.filter { $0.most == true } + rest.prefix(1) + near.filter { $0.most != true } + rest.dropFirst())
            .filter { kind in !entries.contains { $0.kind == kind && isExcluded($0, typed) } }
        // "mother" also begins a day's name.
        let day = word.count > 3
            ? entries.first { !isExcluded($0, typed) && Self.words(of: $0.name).first?.hasPrefix(word) == true }
            : nil
        var found = Found(kinds: kinds, person: who(in: typed), ownFirst: kinds.isEmpty)
        if let first = day?.kind { found.kinds = [first] + kinds.filter { $0 != first } }
        if let later = day?.later, let says = later.says { found.own = Found.Own(name: later.name, says: says) }
        return found
    }

    /// The best of what was found, and the card for any occasion where it says more or there is none yet.
    private func answer(_ scored: [Scored], _ typed: Typed, theirs: Found.Own) -> Found {
        guard let top = scored.first else { return Found(person: who(in: typed), own: theirs, ownFirst: true) }
        let likely = scored.filter { Double($0.match.score) >= Double(top.match.score) * 0.65 }
        let kinds = likely.compactMap(\.entry.kind).filter { $0.kind != CardSheetList.anyOccasion }
        // Someone has died: whoever is named may be the one who did ("my dad passed"), so nobody's name goes along.
        let mourns = (top.entry.kind?.mourns ?? top.entry.later?.mourns) == true
        let person = mourns ? nil : who(in: typed, called: top.match.words)
        // They said more than its own name ("50th anniversary").
        let saidMore = top.match.full && !top.match.whole
        if let later = top.entry.later {
            // Someone has died: the card is offered, and no words with it. Whoever is named may be the one who did
            // ("my dad passed").
            guard let says = later.says else {
                return Found(kinds: kinds, own: Found.Own(name: later.name, quiet: true, kind: later.kind), ownFirst: true)
            }
            // It's known, only without a card of its own yet.
            var own = saidMore ? theirs : Found.Own(name: later.name, says: says)
            own.quiet = later.quiet == true
            own.kind = later.kind
            return Found(kinds: kinds, person: person, own: own, ownFirst: true)
        }
        if top.entry.kind?.kind == CardSheetList.anyOccasion {
            return Found(kinds: kinds, person: person, own: Found.Own(), ownFirst: true)
        }
        var own = saidMore ? theirs : nil
        // Something else there is no card for yet comes close: its words can go on one too.
        if let other = likely.first(where: { $0.match.full && $0.entry.later?.says != nil })?.entry.later, let says = other.says {
            own = Found.Own(name: other.name, says: says, quiet: other.quiet == true)
        }
        return Found(kinds: kinds, person: person, own: top.entry.kind?.quiet == true ? nil : own)
    }
}

// MARK: - How well words name an occasion

extension CardSheetSearch {
    /// While it's only the beginning of a word, a card there is goes before one there isn't yet.
    private static func isBetter(_ a: Scored, _ b: Scored) -> Bool {
        if a.match.score != b.match.score { return a.match.score > b.match.score }
        if (a.entry.kind != nil) != (b.entry.kind != nil) { return a.entry.kind != nil }
        return a.entry.order < b.entry.order
    }

    /// 0: not at all. All the words of one of its terms have to be there, so "good luck" isn't "good news"; the last may
    /// still be being typed. What is left over takes a little off.
    private static func match(_ entry: Entry, _ typed: Typed) -> Match {
        let full = entry.terms.filter { term in term.words.allSatisfy(typed.telling.contains) }
        guard full.isEmpty else {
            let covered = Set(full.flatMap(\.words))
            let left = typed.said.filter { !covered.contains($0) }.count
            let best = full.map { 100 + 20 * ($0.words.count - 1) + ($0.isName ? 10 : 0) }.max() ?? 0
            return Match(score: best - 6 * left, full: true, whole: left == 0, words: covered)
        }
        return Match(score: entry.terms.map { part(of: $0, typed.said) }.max() ?? 0)
    }

    /// Part of a term is there: its beginning, or it with a letter wrong.
    private static func part(of term: Term, _ said: [String]) -> Int {
        guard let last = said.last else { return 0 }
        // Still typing: what is there is how the term begins.
        if said.count <= term.words.count, said.dropLast().elementsEqual(term.words.prefix(said.count - 1)),
           last.count > 1 || said.count > 1, term.words[said.count - 1].hasPrefix(last) {
            return term.isName ? 60 : 42
        }
        if term.isName, said.count == 1, last.count > 2, term.words.contains(where: { $0.hasPrefix(last) }) { return 46 }
        if term.words.count == 1, said.contains(where: { isNearly($0, term.words[0]) }) {
            return max(0, (term.isName ? 56 : 40) - 4 * (said.count - 1))
        }
        return 0
    }

    /// One word is the other with a letter or two wrong ("birtday"): one for a word of five letters, two from eight.
    static func isNearly(_ a: String, _ b: String) -> Bool {
        let a = Array(a.utf8), b = Array(b.utf8)
        let shorter = min(a.count, b.count)
        let room = shorter >= 8 ? 2 : shorter >= 5 ? 1 : 0
        guard room > 0, abs(a.count - b.count) <= room else { return false }
        var row = Array(0...b.count)
        for i in 1...a.count {
            var next = [i]
            for j in 1...b.count {
                next.append(min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1)))
            }
            row = next
        }
        return row[b.count] <= room
    }
}

// MARK: - Words

extension CardSheetSearch {
    private static let leading = wordSet("a an the for to my our send sending write make i im need want get some")
    private static let trailing = wordSet("a an the for to my our of and")

    /// What they typed, as it can stand on a card: "a good luck card for my brother" is "Good luck".
    static func asWritten(_ text: String, person: Set<String>, limit: Int) -> String {
        var words = text
            .split(whereSeparator: \.isWhitespace)
            .map(String.init)
            .filter { $0.range(of: "^e?-?cards?$", options: [.regularExpression, .caseInsensitive]) == nil }
        if let last = words.last, person.contains(plain(last)), words.firstIndex(where: { person.contains(plain($0)) }) == words.count - 1 {
            words.removeLast()
        }
        while let first = words.first, leading.contains(plain(first)) {
            words.removeFirst()
        }
        while let last = words.last, trailing.contains(plain(last)) {
            words.removeLast()
        }
        var line = ""
        for word in words {
            let next = line.isEmpty ? word : "\(line) \(word)"
            guard next.unicodeScalars.count <= limit else { break }
            line = next
        }
        if line.isEmpty { line = String(String.UnicodeScalarView(words.joined(separator: " ").unicodeScalars.prefix(limit))) }
        return capital(line)
    }

    /// Letters alone: "Mother’s Day" and "mothers day" are one, "b-day" is "bday", and "quinceañera" is "quinceanera".
    static func plain(_ text: String) -> String {
        text.lowercased().decomposedStringWithCanonicalMapping
            .replacingOccurrences(of: "[\\u0300-\\u036f'’‘]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "(^|[^a-z])([a-z])-(?=[a-z])", with: "$1$2", options: .regularExpression)
            .replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }

    static func words(of text: String) -> [String] {
        plain(text).split(separator: " ").map(String.init)
    }

    /// The server's lists, a comma between two.
    static func list(_ text: String?) -> [String] {
        (text ?? "").split(separator: ",").map(String.init)
    }

    static func wordSet(_ text: String?) -> Set<String> {
        Set(list(text).flatMap { words(of: $0) })
    }

    static func capital(_ text: String) -> String {
        text.prefix(1).uppercased() + text.dropFirst()
    }
}
