//
//  BusinessLocationDTOs.swift
//  Pantopus
//
//  Adding and editing a business's locations and their special (holiday) days: the bodies
//  `backend/routes/businesses.js` takes and what it answers.
//

import Foundation

/// What a location is, as its owner says it (`location_intent`). The server keeps it as `location_type`.
public enum BusinessPlaceKind: String, CaseIterable, Sendable, Identifiable {
    case storefront = "CUSTOMER_FACING"
    case office = "OFFICE_NOT_PUBLIC"
    case warehouse = "WAREHOUSE"
    case home = "HOME_BASED_PRIVATE"
    case travels = "SERVICE_AREA_ONLY"
    case mailing = "MAILING_ONLY"

    public var id: String {
        rawValue
    }

    /// The kind a saved location has; nil for one nobody has named yet.
    public init?(locationType: String?) {
        switch locationType {
        case "storefront": self = .storefront
        case "office": self = .office
        case "warehouse": self = .warehouse
        case "home_based_private": self = .home
        case "service_area_only": self = .travels
        case "mailing_only": self = .mailing
        default: return nil
        }
    }
}

/// `POST /api/businesses/:businessId/locations` and `PATCH …/:locationId`: only what is sent changes. An empty string
/// clears a suite or a phone.
public struct SaveBusinessLocationRequest: Encodable, Sendable, Equatable {
    public var label: String?
    public var isPrimary: Bool?
    public var address: String?
    public var address2: String?
    public var city: String?
    public var state: String?
    public var zipcode: String?
    public var phone: String?
    public var locationIntent: String?
    /// The owner chose to show a home's exact address; sent only for a home.
    public var showExactLocation: Bool?
    public var serviceArea: ServiceArea?

    /// How far the business travels; a nil radius clears it.
    public struct ServiceArea: Encodable, Sendable, Equatable {
        public let radiusMiles: Double?
        public let centerLat: Double?
        public let centerLng: Double?

        private enum CodingKeys: String, CodingKey {
            case radiusMiles = "radius_miles"
            case centerLat = "center_lat"
            case centerLng = "center_lng"
        }
    }

    public init() {}

    private enum CodingKeys: String, CodingKey {
        case label, address, address2, city, state, zipcode, phone
        case isPrimary = "is_primary"
        case locationIntent = "location_intent"
        case showExactLocation = "show_exact_location"
        case serviceArea = "service_area"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(label, forKey: .label)
        try c.encodeIfPresent(isPrimary, forKey: .isPrimary)
        try c.encodeIfPresent(address, forKey: .address)
        try c.encodeIfPresent(address2, forKey: .address2)
        try c.encodeIfPresent(city, forKey: .city)
        try c.encodeIfPresent(state, forKey: .state)
        try c.encodeIfPresent(zipcode, forKey: .zipcode)
        try c.encodeIfPresent(phone, forKey: .phone)
        try c.encodeIfPresent(locationIntent, forKey: .locationIntent)
        try c.encodeIfPresent(showExactLocation, forKey: .showExactLocation)
        guard let serviceArea else { return }
        if serviceArea.radiusMiles == nil {
            try c.encodeNil(forKey: .serviceArea)
        } else {
            try c.encode(serviceArea, forKey: .serviceArea)
        }
    }
}

/// `POST` and `PATCH …/locations` answer: the row as it now is.
public struct SaveBusinessLocationResponse: Decodable, Sendable {
    public let location: BusinessLocationDTO
}

/// `POST …/locations/:locationId/special-hours` and `PATCH …/:shId`.
public struct SaveSpecialHoursRequest: Encodable, Sendable, Equatable {
    public let date: String
    /// The last day, for several days in a row; only when adding.
    public var endDate: String?
    public let label: String
    public let openTime: String?
    public let closeTime: String?
    public let isClosed: Bool

    private enum CodingKeys: String, CodingKey {
        case date, label
        case endDate = "end_date"
        case openTime = "open_time"
        case closeTime = "close_time"
        case isClosed = "is_closed"
    }

    /// The times go as null when there are none: a day changed to "Closed" loses its old hours.
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(date, forKey: .date)
        try c.encodeIfPresent(endDate, forKey: .endDate)
        try c.encode(label, forKey: .label)
        try c.encode(openTime, forKey: .openTime)
        try c.encode(closeTime, forKey: .closeTime)
        try c.encode(isClosed, forKey: .isClosed)
    }
}

/// `GET …/special-hours` → `{ specialHours }`, past days included.
public struct BusinessSpecialHoursResponse: Decodable, Sendable {
    public let specialHours: [BusinessSpecialHourDTO]
}
