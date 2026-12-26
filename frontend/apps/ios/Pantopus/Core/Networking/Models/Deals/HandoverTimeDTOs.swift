//
//  HandoverTimeDTOs.swift
//  Pantopus
//
//  A new time for a handover that both agree on (`docs/product/deal-agent/09-commitment-contract.md`, section 11.1). Until the other one
//  says yes the old time stands. Every sentence and every limit is the server's.
//

import Foundation

/// `time` on `reservation.now`. Missing from the handover time on, and wherever nothing can be moved.
public struct HandoverTime: Decodable, Sendable, Hashable {
    /// One of the seller's own hours.
    public struct Choice: Decodable, Sendable, Hashable, Identifiable {
        public let startsAt: String
        public let endsAt: String
        /// "Sunday · 2–4 PM".
        public let label: String

        public var id: String {
            startsAt
        }

        private enum CodingKeys: String, CodingKey {
            case label
            case startsAt = "starts_at"
            case endsAt = "ends_at"
        }
    }

    public struct Suggest: Decodable, Sendable, Hashable {
        public let label: String
        public let title: String
        public let line: String
        /// The earliest it can begin, and by when it has to be over: a day before the bank ends the hold.
        public let from: String
        public let until: String
        public let choices: [Choice]
        public let send: String
    }

    /// The one that waits for an answer.
    public struct Open: Decodable, Sendable, Hashable {
        public let id: String
        public let mine: Bool
        public let title: String
        public let when: String
        public let line: String
        public let expiresAt: String?
        /// Nil for whoever suggested it.
        public let yes: String?
        public let no: String?
        /// Nil for whoever has to answer.
        public let takeBack: String?

        private enum CodingKeys: String, CodingKey {
            case id, mine, title, when, line, yes, no
            case expiresAt = "expires_at"
            case takeBack = "take_back"
        }
    }

    public let suggest: Suggest?
    public let open: Open?
    /// Why nothing can be suggested any more.
    public let note: String?
}

/// `POST …/time`: a suggestion, or an answer to the one that is open.
public struct HandoverTimeBody: Encodable, Sendable {
    public enum What: String, Encodable, Sendable {
        case suggest, yes, no
        case takeBack = "take_back"
    }

    let what: What
    var id: String?
    var startsAt: String?
    var endsAt: String?

    private enum CodingKeys: String, CodingKey {
        case what, id
        case startsAt = "starts_at"
        case endsAt = "ends_at"
    }
}
