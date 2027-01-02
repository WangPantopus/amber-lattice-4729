//
//  ServiceWaysDTOs.swift
//  Pantopus
//
//  What a customer can do with a service beside booking it (walk in, ask for an estimate, call, the business's own
//  website), behind `public_scheduling`: on the business's public page, beside a booking link that can't be used now, and
//  in the team's "Online booking" sheet. Every word is the server's. Route `backend/services/scheduling/serviceWays.js`.
//

import Foundation

/// One way, as customers see it.
public struct ServiceWayDTO: Decodable, Sendable, Hashable, Identifiable {
    /// `book` · `request_time` · `walk_in` · `estimate` · `call` · `provider_page`. One this build doesn't know isn't drawn.
    public let key: String
    public let label: String
    public let detail: String?
    public let needsSignIn: Bool
    public let url: String?
    /// Of `walk_in`: where, among the page's own locations.
    public let locationIds: [String]
    public let phone: String?

    public var id: String {
        key
    }

    private enum CodingKeys: String, CodingKey {
        case key, label, detail, url, phone
        case needsSignIn = "needs_sign_in"
        case locationIds = "location_ids"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        label = try c.decode(String.self, forKey: .label)
        detail = c.lenient(String.self, forKey: .detail)
        needsSignIn = c.lenient(Bool.self, forKey: .needsSignIn) ?? false
        url = c.lenient(String.self, forKey: .url)
        locationIds = c.lossyList(String.self, forKey: .locationIds)
        phone = c.lenient(String.self, forKey: .phone)
    }
}

/// `ways` on a service of the public page, without those this build can't read. Never the reason a page can't be read.
public struct ServiceWayListDTO: Decodable, Sendable, Hashable {
    public let ways: [ServiceWayDTO]

    public init(from decoder: any Decoder) throws {
        ways = (try? LossyList<ServiceWayDTO>(from: decoder))?.items ?? []
    }
}

/// Places of a business with their hours, as its public page has them.
public struct BusinessPlacesDTO: Decodable, Sendable, Hashable {
    public let locations: [BusinessLocationDTO]
    public let hours: [BusinessHoursDTO]
    public let specialHours: [BusinessSpecialHourDTO]
    /// Whether each is open now, by its id.
    public let openNow: [String: Bool]

    private struct Open: Decodable {
        let id: String
        let isOpenNow: Bool?

        enum CodingKeys: String, CodingKey {
            case id
            case isOpenNow = "is_open_now"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case locations, hours
        case specialHours = "special_hours"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        locations = c.lossyList(BusinessLocationDTO.self, forKey: .locations)
        hours = c.lossyList(BusinessHoursDTO.self, forKey: .hours)
        specialHours = c.lossyList(BusinessSpecialHourDTO.self, forKey: .specialHours)
        let open = c.lossyList(Open.self, forKey: .locations)
        openNow = Dictionary(open.compactMap { row in row.isOpenNow.map { (row.id, $0) } }) { first, _ in first }
    }

    public init(_ page: BusinessPublicResponse) {
        locations = page.locations
        hours = page.hours
        specialHours = page.specialHours
        openNow = page.openNow
    }
}

/// `other_ways` beside a booking link that can't be used now: off (404) or paused (200).
public struct OtherWaysDTO: Decodable, Sendable, Hashable {
    public struct Business: Decodable, Sendable, Hashable {
        /// With `itemId`, what an estimate is asked with. Missing from a server that doesn't say: the page has it.
        public let id: String?
        public let name: String?
        public let username: String
    }

    public let service: String
    public let itemId: String?
    public let business: Business
    public let ways: [ServiceWayDTO]
    public let places: BusinessPlacesDTO

    private enum CodingKeys: String, CodingKey {
        case service, business, ways
        case itemId = "item_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        service = try c.decode(String.self, forKey: .service)
        business = try c.decode(Business.self, forKey: .business)
        itemId = c.lenient(String.self, forKey: .itemId)
        ways = c.lossyList(ServiceWayDTO.self, forKey: .ways)
        places = try BusinessPlacesDTO(from: decoder)
    }
}

/// A link's answer, read for `other_ways` alone.
struct OtherWaysAnswer: Decodable {
    let otherWays: OtherWaysDTO?

    private enum CodingKeys: String, CodingKey {
        case otherWays = "other_ways"
    }

    init(from decoder: any Decoder) throws {
        otherWays = try decoder.container(keyedBy: CodingKeys.self).lenient(OtherWaysDTO.self, forKey: .otherWays)
    }
}

// MARK: - The team's sheet

/// `ways` in the "Online booking" sheet's answer.
public struct ServiceWaysSheetDTO: Decodable, Sendable, Hashable {
    /// One the business can switch on: what it does, and why customers don't see it.
    public struct Choice: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        public let detail: String?
        public let isOn: Bool
        public let whyNot: String?
        /// `hours` · `location` · `phone` · `website`: what mends it.
        public let fix: String?

        public var id: String {
            key
        }

        private enum CodingKeys: String, CodingKey {
            case key, label, detail, fix
            case isOn = "on"
            case whyNot = "why_not"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = try c.decode(String.self, forKey: .key)
            label = try c.decode(String.self, forKey: .label)
            detail = c.lenient(String.self, forKey: .detail)
            isOn = c.lenient(Bool.self, forKey: .isOn) ?? false
            whyNot = c.lenient(String.self, forKey: .whyNot)
            fix = c.lenient(String.self, forKey: .fix)
        }
    }

    /// Nil, as `choices` is, for someone who may only look.
    public let chosen: [String]?
    public let choices: [Choice]?
    /// What customers see as it is saved.
    public let signedOut: [ServiceWayDTO]
    public let signedIn: [ServiceWayDTO]

    private enum CodingKeys: String, CodingKey {
        case chosen, choices, preview
    }

    private enum PreviewKeys: String, CodingKey {
        case signedOut = "signed_out"
        case signedIn = "signed_in"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        chosen = c.lenient([String].self, forKey: .chosen)
        choices = c.lenient(LossyList<Choice>.self, forKey: .choices)?.items
        let preview = try? c.nestedContainer(keyedBy: PreviewKeys.self, forKey: .preview)
        signedOut = preview?.lossyList(ServiceWayDTO.self, forKey: .signedOut) ?? []
        signedIn = preview?.lossyList(ServiceWayDTO.self, forKey: .signedIn) ?? []
    }
}

/// `POST …/catalog/items/:itemId/ways`: all that are wanted, and those the sheet opened with.
public struct ServiceWaysRequest: Encodable, Sendable, Hashable {
    public let ways: [String]
    public let seen: [String]
}
