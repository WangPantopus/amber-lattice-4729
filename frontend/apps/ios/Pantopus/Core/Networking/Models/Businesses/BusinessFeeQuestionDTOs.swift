//
//  BusinessFeeQuestionDTOs.swift
//  Pantopus
//
//  "This was already my customer" (backend/services/businessMoney/feeCases.js):
//  a payment's `fee_question`, and the statement's `fee_corrections`.
//

import Foundation

/// What the business can ask about a payment's fee, and its question with Pantopus's answer. Every word is the server's.
public struct BusinessFeeQuestionDTO: Decodable, Sendable, Hashable {
    public let canAsk: Bool
    /// The answer was no, and it can be asked once more in new words.
    public let again: Bool
    /// About what would come back.
    public let centsText: String?
    public let ways: [Way]
    public let question: Question?

    private enum CodingKeys: String, CodingKey {
        case canAsk = "can_ask"
        case again
        case centsText = "cents_text"
        case ways
        case question
    }

    /// How the business knew the customer.
    public struct Way: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let text: String

        public var id: String {
            key
        }
    }

    public struct Question: Decodable, Sendable, Hashable {
        /// "FC-1F2E-3D4C".
        public let number: String
        /// `open` · `yes` · `no`.
        public let state: String
        public let reason: String
        public let text: String
        public let answer: Answer?
        /// The no to the question before this one.
        public let before: Before?
    }

    public struct Answer: Decodable, Sendable, Hashable {
        public let note: String
    }

    public struct Before: Decodable, Sendable, Hashable {
        public let note: String
    }
}

/// Body of `POST /api/businesses/:id/payments/:paymentId/fee-question`.
public struct BusinessFeeQuestionRequest: Encodable, Sendable, Hashable {
    public let reason: String
    public let way: String

    public init(reason: String, way: String) {
        self.reason = reason
        self.way = way
    }
}

public extension BusinessStatementDTO {
    /// A fee corrected in the month; the sale may be of an earlier one.
    struct FeeCorrection: Decodable, Sendable, Hashable, Identifiable {
        public let paymentId: String
        /// `YYYY-MM-DD`.
        public let on: String
        public let soldOn: String
        /// "An invoice".
        public let what: String
        public let cents: Int

        public var id: String {
            paymentId
        }

        private enum CodingKeys: String, CodingKey {
            case paymentId = "payment_id"
            case on
            case soldOn = "sold_on"
            case what
            case cents
        }
    }
}
