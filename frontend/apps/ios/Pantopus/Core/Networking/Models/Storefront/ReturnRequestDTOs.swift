//
//  ReturnRequestDTOs.swift
//  Pantopus
//
//  What a return's calls send, and the shop's setting for returns as it is read and changed.
//

import Foundation

// MARK: - What is sent

/// `POST /api/orders/:orderId/return`.
public struct ReturnAskBody: Encodable, Sendable {
    public struct Item: Encodable, Sendable, Hashable {
        public let id: String
        public let quantity: Int
    }

    public let items: [Item]
    public let reason: String
    public let words: String?
    public let way: String
}

/// `POST /api/orders/:orderId/return/sent`.
public struct ReturnSentBody: Encodable, Sendable {
    public let carrier: String?
    public let number: String?
}

/// `POST …/orders/:orderId/return/answer`.
public struct ReturnAnswerBody: Encodable, Sendable {
    public let id: String
    public let yes: Bool
    public let note: String?
}

/// `POST …/orders/:orderId/return/came-back`. `amountCents` nil is all of it.
public struct ReturnCameBackBody: Encodable, Sendable {
    public let id: String
    public let clientRequestId: String
    public let condition: String
    public let restock: Bool
    public let amountCents: Int?
    public let note: String?

    private enum CodingKeys: String, CodingKey {
        case id, condition, restock, note
        case clientRequestId = "client_request_id"
        case amountCents = "amount_cents"
    }
}

// MARK: - The shop's setting

/// `returns` of the ordering settings.
public struct ReturnSettingsDTO: Decodable, Sendable, Hashable {
    public struct Place: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String?
        public let address: String
    }

    public struct Item: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let returnable: Bool
        public let canChange: Bool

        private enum CodingKeys: String, CodingKey {
            case id, name, returnable
            case canChange = "can_change"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            name = try c.decode(String.self, forKey: .name)
            returnable = c.lenient(Bool.self, forKey: .returnable) ?? false
            canChange = c.lenient(Bool.self, forKey: .canChange) ?? false
        }
    }

    /// 0, 14 or 30; nil: never chosen.
    public let days: Int?
    public let postage: String?
    public let byMail: Bool
    public let inPerson: Bool
    public let locationId: String?
    public let places: [Place]
    public let items: [Item]
    /// How customers read each choice: "0", "14.customer", "30.shop", "30.none" (no mail).
    public let customersReadIf: [String: ReturnRuleDTO]

    private enum CodingKeys: String, CodingKey {
        case days, postage, places, items
        case byMail = "by_mail"
        case inPerson = "in_person"
        case locationId = "location_id"
        case customersReadIf = "customers_read_if"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        days = c.lenient(Int.self, forKey: .days)
        postage = c.lenient(String.self, forKey: .postage)
        byMail = c.lenient(Bool.self, forKey: .byMail) ?? false
        inPerson = c.lenient(Bool.self, forKey: .inPerson) ?? false
        locationId = c.lenient(String.self, forKey: .locationId)
        places = c.lossyList(Place.self, forKey: .places)
        items = c.lossyList(Item.self, forKey: .items)
        customersReadIf = c.lenient([String: ReturnRuleDTO].self, forKey: .customersReadIf) ?? [:]
    }
}

/// `{ commerce_settings }` with its `returns`: nil from a server without it, or where it couldn't be read.
public struct ReturnSettingsResponse: Decodable, Sendable, Hashable {
    public let settings: CommerceSettingsDTO
    public let returns: ReturnSettingsDTO?

    private enum CodingKeys: String, CodingKey {
        case settings = "commerce_settings"
    }

    private struct Holder: Decodable {
        let returns: ReturnSettingsDTO?

        private enum CodingKeys: String, CodingKey {
            case returns
        }

        init(from decoder: any Decoder) throws {
            returns = try decoder.container(keyedBy: CodingKeys.self).lenient(ReturnSettingsDTO.self, forKey: .returns)
        }
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        settings = try c.decode(CommerceSettingsDTO.self, forKey: .settings)
        returns = c.lenient(Holder.self, forKey: .settings)?.returns
    }
}

/// `{ returns: … }` for the settings' `PATCH`. With no returns only `days` is sent.
public struct ReturnSettingsPatch: Encodable, Sendable, Hashable {
    public struct Values: Encodable, Sendable, Hashable {
        public let days: Int
        public var postage: String?
        public var byMail: Bool?
        public var inPerson: Bool?
        public var locationId: String?

        private enum CodingKeys: String, CodingKey {
            case days, postage
            case byMail = "by_mail"
            case inPerson = "in_person"
            case locationId = "location_id"
        }
    }

    public let returns: Values
}

/// `POST …/catalog/items/returnable`.
public struct ReturnableChange: Encodable, Sendable, Hashable {
    public let add: [String]
    public let remove: [String]
}

public struct ReturnableResponse: Decodable, Sendable, Hashable {
    public let returns: ReturnSettingsDTO
}
