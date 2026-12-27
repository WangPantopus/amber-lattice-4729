//
//  GigStopReasonDTOs.swift
//  Pantopus
//
//  Why somebody leaves a task, as the server lists it (`docs/product/deal-agent/09-commitment-contract.md`, section 11.2): what the other
//  person reads, what only Pantopus does, and what a private reason does to a late fee.
//

import Foundation

/// One reason. The words are the server's.
struct GigStopChoice: Decodable, Hashable, Identifiable {
    struct Safety: Decodable, Hashable {
        let line: String
        let block: String
        let report: String
    }

    /// "The $5 late fee is waived this time." or "The $5 late fee stays.", where one would be charged.
    struct Fee: Decodable, Hashable {
        struct Ask: Decodable, Hashable {
            let label: String
            let line: String
        }

        let waived: Bool
        let line: String
        /// It stays, and they can ask for somebody to look at it.
        let ask: Ask?
    }

    /// Nil for "I'd rather not say": then no reason is sent.
    let key: String?
    let label: String
    var safety: Safety?
    var fee: Fee?

    var id: String {
        key ?? "not_said"
    }

    var reason: GigStopReason? {
        key.flatMap(GigStopReason.init(rawValue:))
    }

    /// One this app doesn't know can't be sent.
    var isKnown: Bool {
        key == nil || reason != nil
    }

    init(_ reason: GigStopReason) {
        key = reason.rawValue
        label = reason.label
    }
}

/// "Only Pantopus sees this."
struct GigStopPrivateChoices: Decodable, Hashable {
    let line: String
    let choices: [GigStopChoice]
}

/// Somebody looks at a late fee: nothing is charged before that.
struct GigStopFeeReview: Decodable, Equatable {
    /// `open`, `waived` or `charged`.
    let state: String
    let line: String
}
