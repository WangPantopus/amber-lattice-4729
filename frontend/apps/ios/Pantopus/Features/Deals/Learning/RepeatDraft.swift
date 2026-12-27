//
//  RepeatDraft.swift
//  Pantopus
//
//  "Repeat this" while it is written. A day that isn't touched goes back exactly as the server had it, with everything else it
//  gave: only then do its counts go on.
//

import Foundation

struct RepeatDraft: Equatable {
    var isOn = false
    var every = RepeatTerms.Every.week
    var starts: Date?
    var until: Date?
    var mostEach = 1
    /// As typed; empty is none.
    var most = ""
    var cap = ""
    var hasQuiet = true
    var quiet = RepeatTerms.Quiet(from: "21:00", to: "08:00")
    /// What it was opened with.
    private(set) var was: RepeatTerms?

    init() {}

    init(_ terms: RepeatTerms) {
        isOn = true
        every = terms.every
        starts = DealTimes.date(terms.starts)
        until = DealTimes.date(terms.until)
        mostEach = terms.mostEach
        most = terms.most.map(String.init) ?? ""
        cap = DealMoney.typed(cents: terms.capCents)
        hasQuiet = terms.quiet != nil
        if let quiet = terms.quiet { self.quiet = quiet }
        was = terms
    }

    /// With what is saved; nil for something that doesn't repeat. One that is over starts with a new end: its own has passed.
    init?(page: DealPageResponse) {
        guard let clock = page.repeats?.clock else { return nil }
        self.init(clock)
        guard page.state == "over", let until, until <= Date() else { return }
        self.until = nil
    }

    /// As it is sent; nil while it is off. A poster's also says which tasks it is for.
    func terms(categories: [String]? = nil, windows: [HelperTerms.Window]? = nil) -> RepeatTerms? {
        guard isOn else { return nil }
        var terms = was ?? RepeatTerms()
        terms.every = every
        terms.starts = Self.day(starts, was?.starts)
        terms.until = Self.day(until, was?.until)
        terms.mostEach = mostEach
        terms.most = Int(most).flatMap { $0 > 0 ? $0 : nil }
        terms.capCents = DealMoney.cents(typed: cap)
        terms.quiet = hasQuiet ? quiet : nil
        if let categories {
            terms.categories = categories
            terms.windows = windows
        }
        return terms
    }

    private static func day(_ picked: Date?, _ saved: String?) -> String? {
        guard let picked else { return nil }
        if let saved, DealTimes.date(saved) == picked { return saved }
        return DealTimes.iso(picked)
    }
}

extension DealTermsRest {
    /// A term this app has no field for: which way comes first at the same price, and what was filled in from a preference.
    subscript(name: String) -> JSONValue? {
        get { value(name) }
        set { put(newValue, name) }
    }
}
