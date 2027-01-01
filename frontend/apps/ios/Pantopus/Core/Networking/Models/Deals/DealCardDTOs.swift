//
//  DealCardDTOs.swift
//  Pantopus
//
//  One filled card from "Ask Pantopus" (`docs/product/deal-agent/19-short-sheet-contract.md`, section 3): what was understood, and the
//  whole of what its button would allow. Nothing starts from the words in the chat.
//

import Foundation

public struct DealCardDTO: Decodable, Sendable, Hashable {
    public struct Way: Decodable, Sendable, Hashable {
        public let label: String
        public let link: String?
    }

    /// `buyer`, `helper`, `poster` or `seller`.
    public let role: String
    /// "Here's what I'll do."
    public let lead: String?
    public let allowed: [String]
    public let never: [String]
    public let othersSee: String?
    public let privateLine: String?
    public let endsLine: String?
    /// "Adjust preferences": the short sheet, with what is on the card.
    public let adjust: Way?
    /// "Review task", for something that isn't posted yet: the card then has no button of its own.
    public let review: Way?
    public let task: DealCardTask?
    public let terms: PosterTerms?
    public let said: [String]?

    private enum CodingKeys: String, CodingKey {
        case role, lead, allowed, never, adjust, review, task, terms, said
        case othersSee = "others_see"
        case privateLine = "private_line"
        case endsLine = "ends_line"
    }
}

/// The task a card was made for, as far as the chat knows it. It is posted by its own button, in the composer.
public struct DealCardTask: Decodable, Sendable, Hashable {
    public struct Asked: Decodable, Sendable, Hashable {
        public let key: String
    }

    public let title: String?
    public let description: String?
    public let category: String?
    public let requirements: [Asked]?
    /// Hours.
    public let estimatedDuration: Double?
    public let scheduledStart: String?
    public let timeWindowEnd: String?

    private enum CodingKeys: String, CodingKey {
        case title, description, category, requirements
        case estimatedDuration = "estimated_duration"
        case scheduledStart = "scheduled_start"
        case timeWindowEnd = "time_window_end"
    }
}

/// `GET /api/ai/deals/cards/:id`: the terms behind a card that wasn't tapped yet.
public struct DealCardTerms: Decodable, Sendable {
    public struct Subject: Decodable, Sendable, Hashable {
        public let type: String
        public let id: String?
    }

    public enum Terms: Sendable {
        case poster(PosterTerms)
        case helper(HelperTerms)
        case buyer(BuyerTerms)
        case seller(SellerTerms)
    }

    public let subject: Subject?
    public let terms: Terms
    public let said: [String]

    private enum CodingKeys: String, CodingKey {
        case role, subject, terms, said
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        subject = try box.decodeIfPresent(Subject.self, forKey: .subject)
        said = try box.decodeIfPresent([String].self, forKey: .said) ?? []
        let role = try box.decode(String.self, forKey: .role)
        terms = switch role {
        case "poster": try .poster(box.decode(PosterTerms.self, forKey: .terms))
        case "helper": try .helper(box.decode(HelperTerms.self, forKey: .terms))
        case "buyer": try .buyer(box.decode(BuyerTerms.self, forKey: .terms))
        case "seller": try .seller(box.decode(SellerTerms.self, forKey: .terms))
        default: throw DecodingError.dataCorruptedError(forKey: .role, in: box, debugDescription: "A role this version doesn't know")
        }
    }
}
