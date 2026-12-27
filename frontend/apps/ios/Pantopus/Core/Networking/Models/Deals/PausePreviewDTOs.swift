//
//  PausePreviewDTOs.swift
//  Pantopus
//
//  What stops with "Pause all" and what doesn't, before it is tapped (`docs/product/deal-agent/02-pilot-contract.md`, section 11).
//

import Foundation

/// `GET /api/ai/taken-care-of/pause-preview`: what Pause all stops, and what it doesn't.
public struct PausePreviewResponse: Decodable, Sendable, Hashable {
    public struct Card: Decodable, Sendable, Hashable {
        /// `plain`; `warn` and `good` come with later phases.
        public let tone: String?
        public let title: String
        public let line: String?
        public let link: String?
        /// "See the sale": what its way in is called.
        public let button: String?
    }

    public let title: String
    /// The first says what pauses; each other one is a promise that stays.
    public let cards: [Card]
    public let note: String?
    public let yes: String
    public let no: String
}
