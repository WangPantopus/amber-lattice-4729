//
//  ItemQuestionDTOs.swift
//  Pantopus
//
//  One question for one missing fact, asked of the seller once for everyone who wants to know
//  (`docs/product/deal-agent/07-items-contract.md`, section 6). The server never says who asked, and neither does anything here.
//

import Foundation

/// `POST /api/listings/:id/ask`: rows of the item's own list, six at most.
public struct ItemAskBody: Encodable, Sendable {
    let keys: [String]
}

public struct ItemAskResponse: Decodable, Sendable, Hashable {
    public struct Answer: Decodable, Sendable, Hashable {
        public let key: String
        /// `known`, `asked`, `answered` or `unsure`.
        public let state: String
        public let line: String
    }

    public let answers: [Answer]
}

/// `GET /api/listings/:id/ask`, for its seller: what waits for an answer, the longest waiting first.
public struct ItemQuestions: Decodable, Sendable, Hashable {
    /// Nil for a private thing.
    public let listingId: String?
    public let title: String
    public let factsVersion: Int?
    public let questions: [ItemQuestion]

    private enum CodingKeys: String, CodingKey {
        case title, questions
        case listingId = "listing_id"
        case factsVersion = "facts_version"
    }
}

/// One of them as its seller answers it (04B).
public struct ItemQuestion: Decodable, Sendable, Hashable, Identifiable {
    /// "Add to listing facts": unchecked at first, and what it does is said for each answer.
    public struct Publish: Decodable, Sendable, Hashable {
        public let label: String
        public let checked: Bool
        /// "Anyone who can see this listing will see that the legs come off.", by answer.
        public let sees: [String: String]?
        /// "The seller confirmed that the legs are removable.", by answer.
        public let whatTheySee: [String: String]?
        /// In place of both, for a number or a size.
        public let line: String?
        /// On a private thing: that adding it ends the offers on it, by answer.
        public let ends: [String: String]?
        /// "Save fact and reply".
        public let button: String

        private enum CodingKeys: String, CodingKey {
            case label, checked, sees, line, ends, button
            case whatTheySee = "what_they_see"
        }
    }

    public struct Way: Decodable, Sendable, Hashable {
        public let label: String
        public let line: String
    }

    public let key: String
    /// `yes_no`, `count` or `size`.
    public let type: String
    public let label: String
    public let question: String
    public let min: Int?
    public let max: Int?
    /// "Two people want to know". Never who.
    public let countLine: String
    public let note: String?
    public let unsure: Way
    public let publish: Publish
    public let once: Way
    public let skip: Way

    public var id: String {
        key
    }

    private enum CodingKeys: String, CodingKey {
        case key, type, label, question, min, max, note, unsure, publish, once, skip
        case countLine = "count_line"
    }
}

/// `POST /api/listings/:id/ask/:key/answer`. "Unsure" is an answer too, and makes no claim.
public struct ItemAnswerBody: Encodable, Sendable {
    let answer: ItemFactValue
    let publish: Bool
    let factsVersion: Int?

    private enum CodingKeys: String, CodingKey {
        case answer, publish
        case factsVersion = "facts_version"
    }
}

/// Who was told, in the server's words.
public struct ItemAnswered: Decodable, Sendable, Hashable {
    public let line: String
}
