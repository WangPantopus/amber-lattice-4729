//
//  RepeatDTOs.swift
//  Pantopus
//
//  "Repeat this" (`docs/product/deal-agent/10-learning-contract.md`, section 8): the clock and the caps of something that starts
//  again by itself. A cap is the person's own: it goes only to the server, and comes back only to them.
//

import Foundation

public struct RepeatTerms: Codable, Sendable, Hashable {
    public enum Every: String, Codable, Sendable, CaseIterable, Hashable {
        case week
        case twoWeeks = "two_weeks"
        case month

        var label: String {
            switch self {
            case .week: "Every week"
            case .twoWeeks: "Every two weeks"
            case .month: "Every month"
            }
        }

        /// "Spend a month", as the page of it says.
        var each: String {
            switch self {
            case .week: "a week"
            case .twoWeeks: "in two weeks"
            case .month: "a month"
            }
        }
    }

    /// Nothing is looked for or told between the two, by the clock at home.
    public struct Quiet: Codable, Sendable, Hashable {
        /// "21:00".
        public var from: String
        public var to: String

        public init(from: String, to: String) {
            self.from = from
            self.to = to
        }
    }

    public var every: Every
    /// The first day; nil is today.
    public var starts: String?
    /// The last one, at most 26 weeks away; nil is twelve weeks on.
    public var until: String?
    public var mostEach: Int
    public var most: Int?
    public var capCents: Int?
    public var quiet: Quiet?
    /// A poster's: which of their new tasks.
    public var categories: [String]?
    public var windows: [HelperTerms.Window]?
    /// What this version has no row for goes back as it came: with it the counts go on.
    var rest = DealTermsRest()

    public init(every: Every = .week, mostEach: Int = 1, quiet: Quiet? = Quiet(from: "21:00", to: "08:00")) {
        self.every = every
        self.mostEach = mostEach
        self.quiet = quiet
    }

    private enum CodingKeys: String, CodingKey, CaseIterable {
        case every, starts, until, most, quiet, categories, windows
        case mostEach = "most_each"
        case capCents = "cap_cents"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        every = (try? box.decodeIfPresent(Every.self, forKey: .every)) ?? .week
        starts = try box.decodeIfPresent(String.self, forKey: .starts)
        until = try box.decodeIfPresent(String.self, forKey: .until)
        mostEach = try box.decodeIfPresent(Int.self, forKey: .mostEach) ?? 1
        most = try box.decodeIfPresent(Int.self, forKey: .most)
        capCents = try box.decodeIfPresent(Int.self, forKey: .capCents)
        // Left out is the server's own hours, null is none.
        quiet = box.contains(.quiet) ? try box.decodeIfPresent(Quiet.self, forKey: .quiet) : Quiet(from: "21:00", to: "08:00")
        categories = try box.decodeIfPresent([String].self, forKey: .categories)
        windows = try box.decodeIfPresent([HelperTerms.Window].self, forKey: .windows)
        rest = try DealTermsRest(from: decoder, without: CodingKeys.allCases.map(\.rawValue))
    }

    public func encode(to encoder: any Encoder) throws {
        try rest.encode(to: encoder)
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encode(every, forKey: .every)
        try box.encode(starts, forKey: .starts)
        try box.encode(until, forKey: .until)
        try box.encode(mostEach, forKey: .mostEach)
        try box.encode(most, forKey: .most)
        try box.encode(capCents, forKey: .capCents)
        try box.encode(quiet, forKey: .quiet)
        guard let categories else { return }
        try box.encode(categories, forKey: .categories)
        try box.encode(windows, forKey: .windows)
    }
}

/// What the page of something that repeats has beside a deal's own (section 8, "Its page").
public struct RepeatPage: Decodable, Sendable, Hashable {
    /// Something it started, with a page of its own.
    public struct Running: Decodable, Sendable, Hashable, Identifiable {
        public let dealId: String
        /// A poster's running tasks by their names.
        public let title: String?
        public let state: String?
        public let link: String
        /// "Until Thu at 11:59 PM".
        public let endsLine: String

        public var id: String {
            dealId
        }

        public var isOn: Bool {
            state == "on"
        }

        private enum CodingKeys: String, CodingKey {
            case title, state, link
            case dealId = "deal_id"
            case endsLine = "ends_line"
        }
    }

    /// "Every month, until Mar 23".
    public let often: String
    public let now: [Running]
    public let clock: RepeatTerms

    private enum CodingKeys: String, CodingKey {
        case often, now, terms
    }

    private enum TermsKeys: String, CodingKey {
        case clock = "repeat"
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        often = try box.decodeIfPresent(String.self, forKey: .often) ?? ""
        now = try box.decodeIfPresent([Running].self, forKey: .now) ?? []
        clock = try box.nestedContainer(keyedBy: TermsKeys.self, forKey: .terms).decode(RepeatTerms.self, forKey: .clock)
    }
}

/// On the page of one of several that something repeating started: "One of “Desk”, every week."
public struct RepeatPart: Decodable, Sendable, Hashable {
    public let dealId: String
    public let line: String

    private enum CodingKeys: String, CodingKey {
        case line
        case dealId = "deal_id"
    }
}
