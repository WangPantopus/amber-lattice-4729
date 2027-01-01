//
//  SellingDTOs.swift
//  Pantopus
//
//  `GET /api/listings/selling`: everything a person sells or gives away, public listings and private matches together, what waits for an
//  answer first (`docs/product/deal-agent/08-private-matches-contract.md`, section 5). The order and every sentence are the server's.
//

import Foundation

public struct SellingPage: Decodable, Sendable, Hashable {
    public struct Empty: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
    }

    public let count: Int
    /// "Five offers on three things".
    public let countLine: String?
    public let items: [SellingItem]
    public let empty: Empty?

    private enum CodingKeys: String, CodingKey {
        case count, items, empty
        case countLine = "count_line"
    }
}

public struct SellingItem: Decodable, Sendable, Hashable, Identifiable {
    public let ref: ItemRef
    /// "Public listing" or "Private match": on every row here.
    public let audienceLine: String
    public let title: String
    public let photo: String?
    /// `offers` (one waits for an answer), `promised` or `open`.
    public let state: String?
    public let askingLine: String?
    public let statusLine: String?
    /// Of the offer that waits for an answer, else of the one that was promised.
    public let badge: DealBadge?
    public let countLine: String?
    public let offers: [ItemInboxOffer]
    public let recommendation: ItemInbox.Recommendation?
    public let noPick: String?

    public var id: ItemRef {
        ref
    }

    private enum CodingKeys: String, CodingKey {
        case ref, title, photo, badge, offers, recommendation, state
        case audienceLine = "audience_line"
        case askingLine = "asking_line"
        case statusLine = "status_line"
        case countLine = "count_line"
        case noPick = "no_pick"
    }
}

/// Where an answer goes, exactly as the server gave it: the two kinds go to different services.
public struct OfferSend: Decodable, Sendable, Hashable {
    public let method: String
    public let path: String
    public let body: JSONValue?

    /// Where an address needs the id that the step before it answered with (`{{response.dispatch.id}}`).
    public func endpoint(for id: String?) -> Endpoint? {
        let filled = id.map { path.replacingOccurrences(of: "{{response.dispatch.id}}", with: $0) } ?? path
        return OfferSend(method: method, path: filled, body: body).endpoint
    }

    /// Nil for anything but an address of our own.
    public var endpoint: Endpoint? {
        let isOurs = path.hasPrefix("/api/") && path.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "/-_".contains($0)) }
        guard isOurs, let method: Endpoint.Method = ["POST": .post, "PUT": .put, "DELETE": .delete][method] else { return nil }
        return Endpoint(method: method, path: path, body: body)
    }
}

/// `GET /api/listings/private/:id/inbox`: what Pantopus does with a private thing's offers. The offers themselves stand on its page.
public struct PrivateInbox: Decodable, Sendable, Hashable {
    /// "You ask $450"; "Free" has nothing to compare.
    public let askingLine: String?
    public let title: String
    public let deal: ItemInbox.Instructions?
    public let recommendation: ItemInbox.Recommendation?
    public let noPick: String?

    private enum CodingKeys: String, CodingKey {
        case title, deal, recommendation
        case askingLine = "asking_line"
        case noPick = "no_pick"
    }
}
