//
//  BusinessResourceDTOs.swift
//  Pantopus
//
//  A business's rooms, chairs and equipment, and what one of its services needs
//  of them. Only the business's team reads any of this.
//

import Foundation

/// `GET /api/scheduling/business-resources`; adding, changing and removing answer the whole list too.
public struct BusinessResourceListDTO: Decodable, Sendable, Hashable {
    public struct Kind: Decodable, Sendable, Hashable {
        public let key: String
        public let label: String
    }

    public struct Place: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
    }

    public let resources: [BusinessResourceDTO]
    public let kinds: [Kind]
    /// The business's open places, in its own order.
    public let places: [Place]
    public let canChange: Bool
    public let maxCount: Int

    private enum CodingKeys: String, CodingKey {
        case resources, kinds, places
        case canChange = "can_change"
        case maxCount = "max_count"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        resources = try c.decode([BusinessResourceDTO].self, forKey: .resources)
        kinds = c.lossyList(Kind.self, forKey: .kinds)
        places = c.lossyList(Place.self, forKey: .places)
        canChange = c.lenient(Bool.self, forKey: .canChange) ?? false
        maxCount = max(1, c.lenient(Int.self, forKey: .maxCount) ?? 50)
    }
}

/// One room, or several of the same thing.
public struct BusinessResourceDTO: Decodable, Sendable, Hashable, Identifiable {
    public struct Service: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String

        private enum CodingKeys: String, CodingKey {
            case id = "event_type_id"
            case name
        }
    }

    public let id: String
    public let name: String
    public let kind: String
    public let count: Int
    public let locationId: String?
    /// The place's name, when the business has more than one.
    public let place: String?
    public let neededBy: [Service]
    /// How many visits to come hold it.
    public let comingVisits: Int

    private enum CodingKeys: String, CodingKey {
        case id, name, kind, count, place
        case locationId = "location_id"
        case neededBy = "needed_by"
        case comingVisits = "coming_visits"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        kind = c.lenient(String.self, forKey: .kind) ?? ""
        count = max(1, c.lenient(Int.self, forKey: .count) ?? 1)
        locationId = c.lenient(String.self, forKey: .locationId)
        place = c.lenient(String.self, forKey: .place)
        neededBy = c.lossyList(Service.self, forKey: .neededBy)
        comingVisits = c.lenient(Int.self, forKey: .comingVisits) ?? 0
    }
}

/// `POST` and `PUT …/business-resources` body. A field left out keeps its value.
public struct BusinessResourceRequest: Encodable, Sendable, Hashable {
    public var name: String?
    public var kind: String?
    public var count: Int?
    public var locationId: String?

    private enum CodingKeys: String, CodingKey {
        case name, kind, count
        case locationId = "location_id"
    }
}

/// One thing a service needs, and how many of it each visit takes.
public struct ServiceNeedDTO: Codable, Sendable, Hashable {
    public let id: String
    public var count: Int
}

/// `needs` of a service: what is chosen, and what there is to choose from.
public struct ServiceNeedsDTO: Decodable, Sendable, Hashable {
    public let needs: [ServiceNeedDTO]
    public let resources: [BusinessResourceDTO]
    /// False: nothing can be chosen for this service, and `whyNot` says why.
    public let available: Bool
    public let whyNot: String?
    /// It is done at another place now, so it has to be chosen again.
    public let moved: Bool

    private enum CodingKeys: String, CodingKey {
        case needs, resources, available, moved
        case whyNot = "why_not"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        needs = c.lossyList(ServiceNeedDTO.self, forKey: .needs)
        resources = c.lossyList(BusinessResourceDTO.self, forKey: .resources)
        available = c.lenient(Bool.self, forKey: .available) ?? false
        whyNot = c.lenient(String.self, forKey: .whyNot)
        moved = c.lenient(Bool.self, forKey: .moved) ?? false
    }
}

/// `PUT /api/scheduling/event-types/:id/needs` body: the whole choice; an empty one is "nothing".
public struct ServiceNeedsRequest: Encodable, Sendable, Hashable {
    public let needs: [ServiceNeedDTO]
}

public struct ServiceNeedsResponse: Decodable, Sendable, Hashable {
    public let needs: ServiceNeedsDTO
}

/// A booked visit a refused change would touch.
public struct VisitInTheWayDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let service: String?
    /// "Tue, Jan 5 at 2:00 PM", as the business reads it.
    public let when: String?

    /// What its link says.
    public var words: String {
        let parts = [when, service].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? "A booked visit" : parts.joined(separator: " · ")
    }
}
