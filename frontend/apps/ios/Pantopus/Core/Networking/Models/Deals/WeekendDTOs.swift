//
//  WeekendDTOs.swift
//  Pantopus
//
//  "Plan my weekend" and its schedule (`docs/product/deal-agent/10-learning-contract.md`, section 9). A target is the person's own: it
//  goes only to the server, and comes back only to them. The sums and the words of a schedule are the server's: nothing is added up
//  here, and no state is drawn as another.
//

import Foundation

/// Beside a helper's own terms: which weekend, what they want to earn after costs, and how many jobs at most.
public struct WeekendPlan: Sendable, Hashable {
    /// Its Saturday, "2027-01-02"; nil is the next one with hours left.
    public var weekendOf: String?
    public var targetCents: Int?
    public var mostJobs: Int

    public init(weekendOf: String? = nil, targetCents: Int? = nil, mostJobs: Int = 4) {
        self.weekendOf = weekendOf
        self.targetCents = targetCents
        self.mostJobs = mostJobs
    }
}

public extension HelperTerms {
    /// Nil for any other search.
    var plan: WeekendPlan? {
        get {
            guard case let .object(plan)? = rest.value("plan") else { return nil }
            var given = WeekendPlan()
            if case let .string(day)? = plan["weekend_of"] { given.weekendOf = day }
            if case let .number(cents)? = plan["target_cents"] { given.targetCents = Int(cents) }
            if case let .number(jobs)? = plan["most_jobs"] { given.mostJobs = Int(jobs) }
            return given
        }
        set {
            rest.put(newValue.map { plan in
                .object([
                    "weekend_of": plan.weekendOf.map(JSONValue.string) ?? .null,
                    "target_cents": plan.targetCents.map { .number(Double($0)) } ?? .null,
                    "most_jobs": .number(Double(plan.mostJobs))
                ])
            }, "plan")
        }
    }
}

/// What a plan suggests now, beside what is booked. Nil while it is paused or over.
public struct WeekendSchedule: Decodable, Sendable, Hashable {
    public enum State: String, Sendable, Hashable {
        case paid, done, booked, waiting, suggested, problem
    }

    public struct Money: Decodable, Sendable, Hashable {
        public let key: String
        public let label: String
        public let value: String
    }

    public struct Job: Decodable, Sendable, Hashable, Identifiable {
        public let gigId: String
        public let title: String
        /// "10–11 AM", or "Agree on an hour".
        public let timeLine: String
        /// "Booked · $66 net estimate".
        public let line: String
        public let link: String?
        private let given: String

        public var id: String {
            "\(gigId) \(given)"
        }

        /// A state of a later version is no booking: it is drawn like a bid that waits.
        public var state: State {
            State(rawValue: given) ?? .waiting
        }

        private enum CodingKeys: String, CodingKey {
            case title, line, link
            case gigId = "gig_id"
            case timeLine = "time_line"
            case given = "state"
        }
    }

    public struct Day: Decodable, Sendable, Hashable, Identifiable {
        /// "Saturday", or "No hour yet".
        public let day: String
        public let rows: [Job]
        /// "One hour between Saturday jobs. Travel and the 30-minute buffer fit."
        public let gapLine: String?

        public var id: String {
            day
        }

        private enum CodingKeys: String, CodingKey {
            case day, rows
            case gapLine = "gap_line"
        }
    }

    public struct Button: Decodable, Sendable, Hashable {
        /// "Review Sunday offer".
        public let label: String
        public let link: String
    }

    /// One job's sums: its price, the fee, the travel, and what is left.
    public struct Share: Decodable, Sendable, Hashable, Identifiable {
        public let gigId: String
        public let title: String
        public let rows: [DealRowDTO]

        public var id: String {
            gigId
        }

        private enum CodingKeys: String, CodingKey {
            case title, rows
            case gigId = "gig_id"
        }
    }

    public struct Breakdown: Decodable, Sendable, Hashable {
        public let title: String
        public let jobs: [Share]
    }

    /// "$315 possible · $300 goal".
    public let title: String
    public let money: [Money]
    /// "$95 to go. The $110 job isn't booked yet."
    public let line: String
    public let days: [Day]
    public let note: String
    public let button: Button?
    public let breakdown: Breakdown

    public var jobs: [Job] {
        days.flatMap(\.rows)
    }

    public func job(_ gigId: String?) -> Job? {
        jobs.first { $0.gigId == gigId }
    }

    /// The one the button is about, else the first.
    public var firstJob: String? {
        (jobs.first { $0.link != nil && $0.link == button?.link } ?? jobs.first)?.gigId
    }
}
