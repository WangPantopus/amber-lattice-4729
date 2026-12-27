//
//  HandoverDTOs.swift
//  Pantopus
//
//  An item that is kept for its buyer, and how it changes hands with their card held (`docs/product/deal-agent/09-commitment-contract.md`,
//  sections 5 and 5.1). Every sentence, button and time is the server's; the app works none of them out. The code belongs in no log,
//  notice or picture.
//

import Foundation

/// `reservation` on an offer, for whichever of its two people reads it.
public struct ItemReservation: Decodable, Sendable, Hashable {
    public struct Words: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String
    }

    public struct Release: Decodable, Sendable, Hashable {
        public let label: String
    }

    /// The one step that is missing: the buyer's card.
    public struct Pay: Decodable, Sendable, Hashable {
        public struct Other: Decodable, Sendable, Hashable {
            /// "Other ways to pay".
            public let label: String
            public let line: String
        }

        public let title: String
        /// "Hold it on your card before tomorrow at 1 PM."
        public let line: String
        /// "Hold $230 on my card".
        public let button: String
        public let note: String
        public let other: Other
    }

    /// "Reserved for Jamie until Friday at 11 AM". Nil for one that is over.
    public let title: String?
    public let lead: String?
    public let line: String?
    public let whatHappens: Words?
    public let othersSee: Words?
    public let cancel: Release?
    public let pay: Pay?
    /// Read before the card is held, where no hour is agreed.
    public let beforeHold: String?
    /// Pantopus waits for their hours: they can be changed right there.
    public let changeHours: HoldHoursLink?
    public let now: HandoverNow?

    /// A card is or was held, and the handover's own page leads. Once the hold has ended it is kept as before the first one.
    public var isOnItsPage: Bool {
        now.map { $0.state != "hold_ended" } ?? false
    }

    private enum CodingKeys: String, CodingKey {
        case title, lead, line, cancel, pay, now
        case whatHappens = "what_happens"
        case othersSee = "others_see"
        case beforeHold = "before_hold"
        case changeHours = "change_hours"
    }
}

/// Where the handover stands, while a card is held and for two days after it ended.
public struct HandoverNow: Decodable, Sendable, Hashable {
    /// One of a few to choose from.
    public struct Choice: Decodable, Sendable, Hashable, Identifiable {
        public struct Safety: Decodable, Sendable, Hashable {
            /// "In danger? Call 911."
            public let line: String
            public let block: String
            public let report: String
        }

        public let key: String
        public let label: String
        public let safety: Safety?

        public var id: String {
            key
        }
    }

    /// What nobody but Pantopus reads.
    public struct Private: Decodable, Sendable, Hashable {
        public let line: String
        public let choices: [Choice]
    }

    public struct Cancel: Decodable, Sendable, Hashable {
        public let label: String
        /// The seller is asked first whether they still have it.
        public let asksSeller: Bool?
        /// What happens to the hold: read before the tap.
        public let line: String
        /// Nil while none is asked for.
        public let reasons: [Choice]?
        public let privateReasons: Private?
        public let lateLine: String?
        public let freeUntil: String?

        /// "No reason needed until 1:10 PM.", out of the server's own line.
        public var freeLine: String? {
            line.components(separatedBy: ". ").first { $0.hasPrefix("No reason needed until") }.map { $0.hasSuffix(".") ? $0 : "\($0)." }
        }

        private enum CodingKeys: String, CodingKey {
            case label, line, reasons
            case asksSeller = "asks_seller"
            case privateReasons = "private_reasons"
            case lateLine = "late_line"
            case freeUntil = "free_until"
        }
    }

    public struct Code: Decodable, Sendable, Hashable {
        public let label: String
        public let enabled: Bool
        public let why: String?
        /// The buyer's: get it now, while there is a connection.
        public let fetch: Bool?
        public let showFrom: String?
        public let warning: String?
        /// The seller's.
        public let triesLeft: Int?

        private enum CodingKeys: String, CodingKey {
            case label, enabled, why, fetch, warning
            case showFrom = "show_from"
            case triesLeft = "tries_left"
        }
    }

    public struct Problem: Decodable, Sendable, Hashable {
        public struct HasIt: Decodable, Sendable, Hashable {
            public let question: String
            public let yes: String
            public let no: String
            /// What follows each answer.
            public let yesLine: String?
            public let noLine: String?

            private enum CodingKeys: String, CodingKey {
                case question, yes, no
                case yesLine = "yes_line"
                case noLine = "no_line"
            }
        }

        public let label: String
        public let enabled: Bool?
        public let why: String?
        public let title: String
        /// In bold, above the choices.
        public let warning: String?
        public let choices: [Choice]
        public let hasIt: HasIt
        public let line: String

        private enum CodingKeys: String, CodingKey {
            case label, enabled, why, title, warning, choices, line
            case hasIt = "has_it"
        }
    }

    /// A button, and the question before it where there is one.
    public struct Asks: Decodable, Sendable, Hashable {
        public let label: String
        public let title: String?
        public let body: String?
        public let yes: String?
        public let no: String?
        /// It was said already.
        public let done: Bool?
        public let enabled: Bool?
        public let why: String?
    }

    /// `held`, `asked`, `problem`, `checking`, `hold_ended`, `paid` or `canceled`.
    public let state: String
    public let title: String
    public let line: String
    /// The seller's, in bold, all the time.
    public let warning: String?
    /// While the bank hasn't answered: what happens by itself, and the way out over its button.
    public let note: String?
    public let wayOut: String?
    public let cancel: Cancel?
    public let code: Code?
    public let problem: Problem?
    public let dontHave: Asks?
    public let stillHave: Asks?
    public let handedOver: Asks?
    /// Another time for it, suggested or to suggest.
    public let time: HandoverTime?

    private enum CodingKeys: String, CodingKey {
        case state, title, line, warning, note, cancel, code, problem, time
        case wayOut = "way_out"
        case dontHave = "dont_have"
        case stillHave = "still_have"
        case handedOver = "handed_over"
    }
}

/// What the buyer looks at before their yes.
public struct HandoverCheck: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    /// "It matches the description".
    public let label: String

    public var id: String {
        key
    }
}

/// `POST …/code`: six digits that pay the seller. Never logged, counted or sent anywhere.
public struct HandoverCode: Codable, Sendable, Hashable, CustomStringConvertible, CustomDebugStringConvertible {
    public let code: String
    public let showFrom: String
    public let totalCents: Int
    /// "Giving this code to the seller pays them $230. …"
    public let warning: String

    /// Nothing that prints it says it.
    public var description: String {
        "HandoverCode"
    }

    public var debugDescription: String {
        description
    }

    private enum CodingKeys: String, CodingKey {
        case code, warning
        case showFrom = "show_from"
        case totalCents = "total_cents"
    }
}

public struct HandoverReasonBody: Encodable, Sendable {
    let reason: String?
}

public struct HandoverProblemBody: Encodable, Sendable {
    let what: String
    let hasIt: Bool

    private enum CodingKeys: String, CodingKey {
        case what
        case hasIt = "has_it"
    }
}

public struct HandoverTotalBody: Encodable, Sendable {
    let totalCents: Int
    let termsKey: String

    private enum CodingKeys: String, CodingKey {
        case totalCents = "total_cents"
        case termsKey = "terms_key"
    }
}

public struct HandoverCodeBody: Encodable, Sendable {
    let code: String
}
