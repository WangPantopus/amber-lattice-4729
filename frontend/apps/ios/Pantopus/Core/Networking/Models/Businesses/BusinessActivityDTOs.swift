//
//  BusinessActivityDTOs.swift
//  Pantopus
//
//  The business's activity log (`GET /api/businesses/:businessId/audit-log`, `backend/routes/businessIam.js`), and what
//  handing a business to someone else answers.
//

import Foundation

public struct BusinessActivityResponse: Decodable, Sendable {
    public let entries: [BusinessActivityEntryDTO]

    private enum CodingKeys: String, CodingKey {
        case entries
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        entries = c.lossyList(BusinessActivityEntryDTO.self, forKey: .entries)
    }
}

public struct BusinessActivityEntryDTO: Decodable, Sendable, Identifiable {
    public let id: String
    public let action: String
    public let createdAt: String?
    /// The teammate, by their Local Profile; nil for Pantopus itself or an account that is gone.
    public let actor: Actor?
    public let actorSeat: Seat?
    /// What it was done to, in the log's own words ("Main shop", "P-101"), when it says.
    public let detail: String?

    public struct Actor: Decodable, Sendable {
        public let id: String?
        public let name: String?
    }

    public struct Seat: Decodable, Sendable {
        public let displayName: String?

        private enum CodingKeys: String, CodingKey {
            case displayName = "display_name"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case id, action, actor, metadata
        case createdAt = "created_at"
        case actorSeat = "actor_seat"
    }

    private enum DetailKeys: String, CodingKey, CaseIterable {
        case label, name, title
        case displayName = "display_name"
        case orderNumber = "order_number"
        case itemName = "item_name"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        action = try c.decode(String.self, forKey: .action)
        createdAt = c.lenient(String.self, forKey: .createdAt)
        actor = c.lenient(Actor.self, forKey: .actor)
        actorSeat = c.lenient(Seat.self, forKey: .actorSeat)
        let details = try? c.nestedContainer(keyedBy: DetailKeys.self, forKey: .metadata)
        detail = DetailKeys.allCases.lazy
            .compactMap { details?.lenient(String.self, forKey: $0)?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty }
    }
}

/// `POST /api/businesses/:businessId/transfer-ownership` body: a teammate.
public struct TransferBusinessRequest: Encodable, Sendable {
    public let toUserId: String

    private enum CodingKeys: String, CodingKey {
        case toUserId = "to_user_id"
    }
}
