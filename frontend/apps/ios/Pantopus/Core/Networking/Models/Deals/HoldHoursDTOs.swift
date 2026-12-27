//
//  HoldHoursDTOs.swift
//  Pantopus
//
//  The hours in which Pantopus may hold a card by itself (`docs/product/deal-agent/20-hold-hours-contract.md`): 8 AM to 9 PM unless the
//  person chooses others, or none, and to be changed later. By the clock at the buyer's home.
//

import Foundation

public struct HoldHours: Codable, Sendable, Hashable {
    public enum Day: Codable, Sendable, Hashable {
        /// "18:00" to "02:00" ends the next morning, and "00:00" is midnight at the end of the day.
        case range(from: String, to: String)
        /// No hours at all. Only ever what they chose.
        case any

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            if try container.decodeIfPresent(Bool.self, forKey: .any) == true {
                self = .any
            } else {
                // Hours that are missing are no permission, and never "Any time": then nothing is shown at all.
                self = try .range(from: container.decode(String.self, forKey: .from), to: container.decode(String.self, forKey: .to))
            }
        }

        public func encode(to encoder: any Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            switch self {
            case let .range(from, to):
                try container.encode(from, forKey: .from)
                try container.encode(to, forKey: .to)
            case .any:
                try container.encode(true, forKey: .any)
            }
        }

        private enum CodingKeys: String, CodingKey {
            case from, to, any
        }
    }

    /// Monday to Friday. The hours belong to the day on which they begin.
    public var week: Day
    public var weekend: Day
}

/// `hours`, with everything that is said about them, before they agree and when they change them.
public struct HoldHoursWords: Decodable, Sendable, Hashable {
    public let title: String
    /// The ones it opens with.
    public let week: HoldHours.Day
    public let weekend: HoldHours.Day
    public let anyHour: HoldPermissionSheet.Words
    /// Nil while there are no hours to wait for.
    public let waits: HoldPermissionSheet.Words?
    /// What holds unless they change it: read before they agree.
    public let about: String?
    /// "Any time", with what it can bring.
    public let any: HoldPermissionSheet.Words?
    public let pastMidnight: String?
    /// "Every booking, with its first 30 minutes.": what the page says about other hours begins with it.
    public let waitsFirst: String?
    /// The hours in which somebody sleeps, and what a range that reaches into them can bring. A task's alone.
    public let night: Night?

    public struct Night: Decodable, Sendable, Hashable {
        public let from: String
        public let to: String
        public let line: String
    }

    public let stepMinutes: Int?
    public let leastMinutes: Int?

    public var hours: HoldHours {
        HoldHours(week: week, weekend: weekend)
    }

    private enum CodingKeys: String, CodingKey {
        case title, week, weekend, waits, about, any, night
        case waitsFirst = "waits_first"
        case anyHour = "any_hour"
        case pastMidnight = "past_midnight"
        case stepMinutes = "step_minutes"
        case leastMinutes = "least_minutes"
    }
}

/// "Change hours".
public struct HoldHoursLink: Decodable, Sendable, Hashable {
    public let label: String
    /// The search it is about, said on an offer. The search's own page knows.
    public let dealId: String?

    private enum CodingKeys: String, CodingKey {
        case label
        case dealId = "deal_id"
    }
}

/// The hours of a permission that stands.
public struct HoldHoursStanding: Decodable, Sendable, Hashable {
    /// "8 AM to 9 PM".
    public let text: String
    /// Nil while the bank is being asked.
    public let change: HoldHoursLink?
}

/// `GET …/hold-permission/hours`: the ones they have.
public struct HoldHoursNow: Decodable, Sendable, Hashable {
    public let revision: Int
    /// Why they can't be changed now.
    public let blocked: HoldPermissionSheet.Blocked?
    public let hours: HoldHoursWords
    public let textVersion: Int
    /// "Read and confirm".
    public let save: String
    public let labels: HoldLabels?

    private enum CodingKeys: String, CodingKey {
        case revision, blocked, hours, save, labels
        case textVersion = "text_version"
    }
}

/// What they chose: sent to read the words, and once more with their yes.
public struct HoldHoursBody: Encodable, Sendable, Hashable {
    public let revision: Int
    public let textVersion: Int
    public let hours: HoldHours
    /// Which words they read.
    public var textKey: String?
    /// `face` or `fingerprint`; nil after they signed in again.
    public var verifiedBy: String?

    private enum CodingKeys: String, CodingKey {
        case revision, hours
        case textVersion = "text_version"
        case textKey = "text_key"
        case verifiedBy = "verified_by"
    }
}
