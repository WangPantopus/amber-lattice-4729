//
//  BusinessNeedsYouDTOs.swift
//  Pantopus
//
//  `GET /api/businesses/:businessId/needs-you`: everything at a business that waits for this member, the nearest deadline
//  first. The order, the words and the rights are the server's (`backend/services/businessNeedsYou.js`).
//

import Foundation

public struct BusinessNeedsYouDTO: Decodable, Sendable, Hashable {
    /// When it was read, for what is close to its deadline.
    public let asOf: String
    public let items: [Need]
    /// What couldn't be read just now, a line each: never the same as nothing.
    public let unread: [Unread]

    private enum CodingKeys: String, CodingKey {
        case asOf = "as_of"
        case items
        case unread
    }

    public struct Need: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        /// "order", "pickups", "refund_ask", "table", "booking_request"…: a newer server can name one this app doesn't know.
        public let type: String
        public let title: String
        public let line: String?
        /// "you", or "pantopus" for what the business only has to know.
        public let turn: String
        public let turnText: String
        public let deadline: String?
        public let late: Bool
        /// The web's own path; `DeepLinkRouter` opens the app's screen for it.
        public let link: String?

        private enum CodingKeys: String, CodingKey {
            case id
            case type
            case title
            case line
            case turn
            case turnText = "turn_text"
            case deadline
            case late
            case link
        }

        public var isYourTurn: Bool {
            turn == "you"
        }

        /// What can't wait: a new order, something late, or a deadline within the hour.
        func isUrgent(asOf: String) -> Bool {
            guard isYourTurn else { return false }
            if late || type == "order" { return true }
            guard let end = StorefrontTime.date(deadline), let now = StorefrontTime.date(asOf) else { return false }
            return end.timeIntervalSince(now) < 60 * 60
        }
    }

    public struct Unread: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let line: String

        public var id: String {
            key
        }
    }
}
